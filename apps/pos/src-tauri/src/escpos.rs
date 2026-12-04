//! ESC/POS Raw Thermal Receipt Printer & RJ-11 Cash Drawer Kick Bridge (80mm Printers)
//! Supports direct TCP Port 9100 LAN thermal printers (Epson TM-T20/T88, Star, Xprinter).

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::time::Duration;

/// ESC/POS init + codepage + bold + cut + RJ-11 drawer kick constants
const ESC_INIT: &[u8] = &[0x1B, 0x40];
/// ESC t 19 -> PC858 (Multilingual Latin I + Euro sign) for thermal receipt printers
pub const SELECT_CODEPAGE_PC858: &[u8] = &[0x1B, 0x74, 0x13];
const ALIGN_CENTER: &[u8] = &[0x1B, 0x61, 0x01];
const ALIGN_LEFT: &[u8] = &[0x1B, 0x61, 0x00];
const BOLD_ON: &[u8] = &[0x1B, 0x45, 0x01];
const BOLD_OFF: &[u8] = &[0x1B, 0x45, 0x00];
const PAPER_CUT: &[u8] = &[0x1D, 0x56, 0x41, 0x10];
/// Standard RJ-11 cash drawer kick pulse on Pin 2 (25ms ON, 250ms OFF)
pub const DRAWER_KICK_PULSE: &[u8] = &[0x1B, 0x70, 0x00, 0x19, 0xFA];
/// Hard upper bound for a single thermal receipt payload (prevents memory/LAN printer DoS)
pub const MAX_RECEIPT_BYTES: usize = 64 * 1024;
/// Maximum line items printed in a single receipt buffer
pub const MAX_RECEIPT_LINES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptLine {
    pub name: String,
    pub pack_label: String,
    pub qty: i32,
    pub total_formatted: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptPayload {
    pub store_name: String,
    pub receipt_no: String,
    pub cashier: String,
    pub timestamp: String,
    pub lines: Vec<ReceiptLine>,
    pub discount_formatted: String,
    pub tax_formatted: String,
    pub total_formatted: String,
    pub payment_method: String,
    pub open_cash_drawer: bool,
}

/// Strip C0/C1 control sequences (including ESC 0x1B, GS 0x1D, DEL 0x7F, and U+0080..U+009F)
/// from dynamic text fields so untrusted SKU names, cashier labels, or payment strings cannot
/// inject ESC/POS opcodes or cash-drawer kick pulses.
pub fn sanitize_escpos_text(input: &str) -> String {
    input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

/// Sanitize C0/C1 control sequences and transliterate unsupported SE Asia / currency symbols
/// (such as Cambodian Riel `៛` -> `KHR `, Thai Baht `฿` -> `THB `) for 80mm thermal codepages.
pub fn normalize_escpos_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        if c.is_control() {
            out.push(' ');
            continue;
        }
        match c {
            '៛' => out.push_str("KHR "),
            '฿' => out.push_str("THB "),
            '₫' => out.push_str("VND "),
            '₱' => out.push_str("PHP "),
            '€' => out.push_str("EUR "),
            '£' => out.push_str("GBP "),
            '¥' => out.push_str("JPY "),
            '—' | '–' | '·' => out.push('-'),
            '‘' | '’' => out.push('\''),
            '“' | '”' => out.push('"'),
            _ => out.push(c),
        }
    }
    out.trim().to_string()
}

/// Encode normalized text to single-byte PC858 (Code Page 858) so 80mm thermal printers
/// never print UTF-8 multi-byte mojibake on accented Latin or unsupported Unicode characters.
pub fn encode_cp858(input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    for c in input.chars() {
        let byte = match c {
            '\n' => 0x0A,
            '\r' => 0x0D,
            '\t' => 0x20,
            ' '..='~' => c as u8,
            '€' => 0xD5,
            'Ç' => 0x80,
            'ü' => 0x81,
            'é' => 0x82,
            'â' => 0x83,
            'ä' => 0x84,
            'à' => 0x85,
            'ç' => 0x87,
            'ê' => 0x88,
            'ë' => 0x89,
            'è' => 0x8A,
            'ï' => 0x8B,
            'î' => 0x8C,
            'ì' => 0x8D,
            'Ä' => 0x8E,
            'É' => 0x90,
            'ô' => 0x93,
            'ö' => 0x94,
            'ò' => 0x95,
            'û' => 0x96,
            'ù' => 0x97,
            'Ö' => 0x99,
            'Ü' => 0x9A,
            '£' => 0x9C,
            'á' => 0xA0,
            'í' => 0xA1,
            'ó' => 0xA2,
            'ú' => 0xA3,
            'ñ' => 0xA4,
            'Ñ' => 0xA5,
            '°' => 0xF8,
            _ if c.is_control() => b' ',
            _ => b'?',
        };
        out.push(byte);
    }
    out
}

fn is_combining_mark(c: char) -> bool {
    let u = c as u32;
    matches!(
        u,
        0x0300..=0x036F
            | 0x0E31
            | 0x0E34..=0x0E3A
            | 0x0E47..=0x0E4E
            | 0x0EB1
            | 0x0EB4..=0x0EBC
            | 0x0EC8..=0x0ECD
            | 0x17B4..=0x17D3
            | 0x17DD
            | 0x1AB0..=0x1AFF
            | 0x1DC0..=0x1DFF
            | 0x200B..=0x200D
            | 0x20D0..=0x20FF
            | 0xFE00..=0xFE0F
            | 0xFE20..=0xFE2F
            | 0xFEFF
    )
}

fn is_wide_char(c: char) -> bool {
    let u = c as u32;
    matches!(
        u,
        0x1100..=0x115F
            | 0x231A..=0x231B
            | 0x23E9..=0x23F3
            | 0x23F8..=0x23FA
            | 0x25FD..=0x25FE
            | 0x2614..=0x2615
            | 0x2648..=0x2653
            | 0x267F
            | 0x2693
            | 0x26A1
            | 0x26AA..=0x26AB
            | 0x26BD..=0x26BE
            | 0x26C4..=0x26C5
            | 0x26CE
            | 0x26D4
            | 0x26EA
            | 0x26F2..=0x26F3
            | 0x26F5
            | 0x26FA
            | 0x26FD
            | 0x2705
            | 0x270A..=0x270B
            | 0x2728
            | 0x274C
            | 0x274E
            | 0x2753..=0x2755
            | 0x2757
            | 0x2795..=0x2797
            | 0x27B0
            | 0x27BF
            | 0x2B1B..=0x2B1C
            | 0x2B50
            | 0x2B55
            | 0x2E80..=0x9FFF
            | 0xAC00..=0xD7A3
            | 0xF900..=0xFAFF
            | 0xFE10..=0xFE6F
            | 0xFF00..=0xFF60
            | 0xFFE0..=0xFFE6
            | 0x1F300..=0x1FAFF
            | 0x20000..=0x2FA1F
    )
}

/// Terminal / thermal-font column width estimate for a Unicode scalar value.
pub fn char_display_width(c: char) -> usize {
    if is_combining_mark(c) || c.is_control() {
        0
    } else if is_wide_char(c) {
        2
    } else {
        1
    }
}

/// Truncate text to fit within `max_cols` terminal/thermal monospace columns without splitting wide glyphs.
pub fn truncate_display_width(input: &str, max_cols: usize) -> String {
    if max_cols == 0 {
        return String::new();
    }
    let mut width = 0usize;
    let mut out = String::new();
    for c in input.chars() {
        let w = char_display_width(c);
        if w == 0 && out.is_empty() {
            continue;
        }
        if width + w > max_cols {
            break;
        }
        width += w;
        out.push(c);
    }
    out
}

fn format_receipt_row(left: &str, right: &str, total_cols: usize) -> String {
    if total_cols == 0 {
        return "\n".to_string();
    }
    let clean_right = truncate_display_width(
        &normalize_escpos_text(right),
        total_cols.saturating_sub(2),
    );
    let right_cols: usize = clean_right.chars().map(char_display_width).sum();
    let max_left_cols = total_cols.saturating_sub(right_cols.saturating_add(1));
    let trimmed_left = truncate_display_width(&normalize_escpos_text(left), max_left_cols);
    let left_cols: usize = trimmed_left.chars().map(char_display_width).sum();
    let pad = total_cols.saturating_sub(left_cols + right_cols).max(1);
    let clamped_pad = if left_cols + right_cols >= total_cols { 0 } else { pad };
    if clamped_pad == 0 {
        format!("{trimmed_left}{clean_right}\n")
    } else {
        format!("{trimmed_left}{}{clean_right}\n", " ".repeat(clamped_pad))
    }
}

/// Standard raw/LPD/IPP thermal receipt printer TCP ports (Epson, Star, Xprinter, Bixolon).
pub const ALLOWED_PRINTER_PORTS: &[u16] = &[9100, 9101, 9102, 9103, 515, 631];

/// Validate that a target LAN printer socket address is strictly an RFC1918 / IPv6 ULA private
/// LAN address on an allowed printer port (9100-9103, 515, 631). Loopback is blocked by default
/// to prevent SSRF/local-service pivoting unless `allow_loopback` is explicitly enabled.
pub fn validate_lan_printer_addr_with_options(
    addr: &str,
    allow_loopback: bool,
) -> Result<SocketAddr, String> {
    let socket: SocketAddr = addr
        .trim()
        .parse()
        .map_err(|e| format!("Invalid printer addr: {e}"))?;
    if !ALLOWED_PRINTER_PORTS.contains(&socket.port()) {
        return Err(format!(
            "Printer port {} is not permitted (allowed thermal printer ports: 9100-9103, 515, 631).",
            socket.port()
        ));
    }
    let is_loopback = socket.ip().is_loopback();
    if is_loopback && !allow_loopback {
        return Err(format!(
            "Refusing to connect to loopback printer address {} unless explicitly enabled.",
            socket.ip()
        ));
    }
    let allowed = match socket.ip() {
        IpAddr::V4(v4) => v4.is_private() || (allow_loopback && v4.is_loopback()),
        IpAddr::V6(v6) => {
            let seg0 = v6.segments()[0];
            (seg0 & 0xfe00) == 0xfc00 || (allow_loopback && v6.is_loopback())
        }
    };
    if !allowed {
        return Err(format!(
            "Refusing to connect to non-LAN printer address: {}",
            socket.ip()
        ));
    }
    Ok(socket)
}

/// Validate a LAN printer socket address with strict production defaults (RFC1918/ULA + printer ports only).
/// Set `SMOS_ALLOW_LOOPBACK_PRINTER=1` only for local printer simulator development.
pub fn validate_lan_printer_addr(addr: &str) -> Result<SocketAddr, String> {
    let allow_loopback = std::env::var("SMOS_ALLOW_LOOPBACK_PRINTER")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    validate_lan_printer_addr_with_options(addr, allow_loopback)
}

/// Build an 80mm (48-char width) ESC/POS byte buffer ready to stream to TCP:9100 or USB.
/// Enforces `MAX_RECEIPT_LINES` and `MAX_RECEIPT_BYTES` while preserving footer, paper cut, and optional drawer kick.
pub fn build_escpos_receipt(receipt: &ReceiptPayload) -> Vec<u8> {
    build_escpos_receipt_with_limit(receipt, MAX_RECEIPT_BYTES)
}

fn build_escpos_receipt_with_limit(receipt: &ReceiptPayload, max_bytes: usize) -> Vec<u8> {
    let mut footer: Vec<u8> = Vec::with_capacity(320);
    footer.extend_from_slice(b"------------------------------------------------\n");
    footer.extend_from_slice(&encode_cp858(&format_receipt_row(
        "Promotions / Discount:",
        &receipt.discount_formatted,
        48,
    )));
    footer.extend_from_slice(&encode_cp858(&format_receipt_row(
        "Included Tax:",
        &receipt.tax_formatted,
        48,
    )));
    footer.extend_from_slice(BOLD_ON);
    footer.extend_from_slice(&encode_cp858(&format_receipt_row(
        "TOTAL:",
        &receipt.total_formatted,
        48,
    )));
    footer.extend_from_slice(BOLD_OFF);
    footer.extend_from_slice(&encode_cp858(&format_receipt_row(
        "Tender:",
        &receipt.payment_method,
        48,
    )));
    footer.extend_from_slice(b"\n");
    footer.extend_from_slice(ALIGN_CENTER);
    footer.extend_from_slice(b"Thank you for shopping with us!\n\n\n");
    footer.extend_from_slice(PAPER_CUT);

    if receipt.open_cash_drawer {
        footer.extend_from_slice(DRAWER_KICK_PULSE);
    }

    let mut buf: Vec<u8> = Vec::with_capacity(1024.min(max_bytes));
    buf.extend_from_slice(ESC_INIT);
    buf.extend_from_slice(SELECT_CODEPAGE_PC858);
    buf.extend_from_slice(ALIGN_CENTER);
    buf.extend_from_slice(BOLD_ON);
    buf.extend_from_slice(&encode_cp858(&format!(
        "{}\n",
        truncate_display_width(&normalize_escpos_text(&receipt.store_name), 48)
    )));
    buf.extend_from_slice(BOLD_OFF);
    buf.extend_from_slice(&encode_cp858(&format!(
        "{}\n",
        truncate_display_width(
            &format!("Receipt: {}", normalize_escpos_text(&receipt.receipt_no)),
            48
        )
    )));
    buf.extend_from_slice(&encode_cp858(&format!(
        "{}\n",
        truncate_display_width(
            &format!(
                "{} | {}",
                normalize_escpos_text(&receipt.timestamp),
                normalize_escpos_text(&receipt.cashier)
            ),
            48
        )
    )));
    buf.extend_from_slice(b"------------------------------------------------\n");
    buf.extend_from_slice(ALIGN_LEFT);

    let max_body_bytes = max_bytes.saturating_sub(footer.len());
    let trunc_notice = b"... (remaining items truncated)\n";
    let mut truncated = receipt.lines.len() > MAX_RECEIPT_LINES;

    for line in receipt.lines.iter().take(MAX_RECEIPT_LINES) {
        let label = format!(
            "{}x {} ({})",
            line.qty,
            normalize_escpos_text(&line.name),
            normalize_escpos_text(&line.pack_label)
        );
        let row = format_receipt_row(&label, &line.total_formatted, 48);
        let encoded_row = encode_cp858(&row);
        if buf.len() + encoded_row.len() + trunc_notice.len() > max_body_bytes {
            truncated = true;
            break;
        }
        buf.extend_from_slice(&encoded_row);
    }

    if truncated && buf.len() + trunc_notice.len() <= max_body_bytes {
        buf.extend_from_slice(trunc_notice);
    }

    if buf.len() + footer.len() <= max_bytes {
        buf.extend_from_slice(&footer);
    } else {
        let keep_body = max_bytes.saturating_sub(footer.len());
        buf.truncate(keep_body);
        buf.extend_from_slice(&footer);
        if buf.len() > max_bytes {
            buf.truncate(max_bytes);
        }
    }
    buf
}

/// Transmit raw ESC/POS bytes to a validated LAN thermal printer (e.g., "192.168.1.50:9100").
pub fn send_to_lan_printer(addr: &str, payload: &[u8]) -> Result<(), String> {
    if payload.is_empty() {
        return Err("Refusing to send empty ESC/POS payload.".to_string());
    }
    if payload.len() > MAX_RECEIPT_BYTES {
        return Err(format!(
            "ESC/POS payload ({} bytes) exceeds maximum allowed {} bytes.",
            payload.len(),
            MAX_RECEIPT_BYTES
        ));
    }
    let socket = validate_lan_printer_addr(addr)?;
    let mut stream = TcpStream::connect_timeout(&socket, Duration::from_secs(3))
        .map_err(|e| format!("Failed connecting to printer {addr}: {e}"))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|e| format!("Failed setting printer write timeout: {e}"))?;
    stream
        .write_all(payload)
        .map_err(|e| format!("Failed writing ESC/POS bytes: {e}"))?;
    stream.flush().map_err(|e| format!("Flush error: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_c0_and_c1_control_bytes() {
        let dirty = "Coca\x1b@Cola\x1dp1\nLine\u{0085}End\x7f";
        assert_eq!(sanitize_escpos_text(dirty), "Coca @Cola p1 Line End");
    }

    #[test]
    fn validate_lan_printer_allows_rfc1918_printer_ports_and_blocks_loopback_by_default() {
        assert!(validate_lan_printer_addr_with_options("192.168.1.50:9100", false).is_ok());
        assert!(validate_lan_printer_addr_with_options("10.0.4.12:9101", false).is_ok());
        assert!(validate_lan_printer_addr_with_options("172.16.8.20:631", false).is_ok());
        assert!(validate_lan_printer_addr_with_options("192.168.1.50:515", false).is_ok());
        // Loopback blocked by default to prevent SSRF / local-service pivoting
        assert!(validate_lan_printer_addr_with_options("127.0.0.1:9100", false).is_err());
        assert!(validate_lan_printer_addr_with_options("[::1]:9100", false).is_err());
        // Explicit opt-in permits loopback on standard printer ports only
        assert!(validate_lan_printer_addr_with_options("127.0.0.1:9100", true).is_ok());
        assert!(validate_lan_printer_addr_with_options("[::1]:9100", true).is_ok());
        assert!(validate_lan_printer_addr_with_options("127.0.0.1:5432", true).is_err());
    }

    #[test]
    fn validate_lan_printer_blocks_public_metadata_non_printer_ports_and_zero_port() {
        assert!(validate_lan_printer_addr_with_options("169.254.169.254:80", false).is_err());
        assert!(validate_lan_printer_addr_with_options("8.8.8.8:9100", false).is_err());
        assert!(validate_lan_printer_addr_with_options("192.168.1.50:0", false).is_err());
        assert!(validate_lan_printer_addr_with_options("192.168.1.50:22", false).is_err());
        assert!(validate_lan_printer_addr_with_options("192.168.1.50:5432", false).is_err());
        assert!(validate_lan_printer_addr_with_options("not-an-ip", false).is_err());
    }

    #[test]
    fn send_to_lan_printer_rejects_empty_and_oversized_payloads() {
        assert!(send_to_lan_printer("127.0.0.1:9100", &[]).is_err());
        let huge = vec![b'A'; MAX_RECEIPT_BYTES + 1];
        assert!(send_to_lan_printer("127.0.0.1:9100", &huge).is_err());
    }

    #[test]
    fn receipt_without_drawer_kick_omits_pulse() {
        let payload = ReceiptPayload {
            store_name: "STORE\x1bp".to_string(),
            receipt_no: "R-1".to_string(),
            cashier: "Alex".to_string(),
            timestamp: "2026-11-25 12:00".to_string(),
            lines: vec![ReceiptLine {
                name: "Milk 1L".to_string(),
                pack_label: "Single".to_string(),
                qty: 2,
                total_formatted: "$4.00".to_string(),
            }],
            discount_formatted: "$0.00".to_string(),
            tax_formatted: "$0.36".to_string(),
            total_formatted: "$4.00".to_string(),
            payment_method: "CARD".to_string(),
            open_cash_drawer: false,
        };
        let bytes = build_escpos_receipt(&payload);
        assert!(bytes.starts_with(ESC_INIT));
        assert!(bytes.ends_with(PAPER_CUT));
        assert!(!bytes.ends_with(DRAWER_KICK_PULSE));
    }

    #[test]
    fn receipt_payload_round_trips_through_serde_json() {
        let json = r#"{
            "store_name":"SupermarketOS",
            "receipt_no":"REG-01-9999",
            "cashier":"Elena",
            "timestamp":"2026-11-25 14:00",
            "lines":[{"name":"Soda","pack_label":"6-Pack","qty":1,"total_formatted":"$5.50"}],
            "discount_formatted":"$0.00",
            "tax_formatted":"$0.50",
            "total_formatted":"$5.50",
            "payment_method":"CARD",
            "open_cash_drawer":false
        }"#;
        let parsed: ReceiptPayload = serde_json::from_str(json).expect("valid JSON receipt");
        let reencoded = serde_json::to_string(&parsed).expect("re-serialize receipt");
        assert!(reencoded.contains("REG-01-9999"));
        let bytes = build_escpos_receipt(&parsed);
        assert!(bytes.len() < MAX_RECEIPT_BYTES);
    }

    #[test]
    fn normalizes_sea_currency_and_handles_display_width_truncation() {
        assert_eq!(normalize_escpos_text("Total ៛40,000 / ฿120"), "Total KHR 40,000 / THB 120");
        assert_eq!(normalize_escpos_text("₫50,000 · ₱250"), "VND 50,000 - PHP 250");
        assert_eq!(truncate_display_width("ABC中DEF", 5), "ABC中");
        let row = format_receipt_row("1x 中文字母测试商品", "$12.50", 48);
        assert!(row.ends_with("$12.50\n"));
        assert!(row.contains("1x"));
        let cp_bytes = encode_cp858("Café 20°");
        assert_eq!(cp_bytes, vec![b'C', b'a', b'f', 0x82, b' ', b'2', b'0', 0xF8]);
    }

    #[test]
    fn enforces_max_receipt_bytes_and_preserves_cut_and_drawer_kick() {
        let lines = (0..600)
            .map(|i| ReceiptLine {
                name: format!("Very Long Supermarket Product Name #{i} Extra Description"),
                pack_label: "12-Pack".to_string(),
                qty: 1,
                total_formatted: "$12.34".to_string(),
            })
            .collect();
        let payload = ReceiptPayload {
            store_name: "A".repeat(500),
            receipt_no: "R".repeat(500),
            cashier: "C".repeat(500),
            timestamp: "2026-12-04 12:00".to_string(),
            lines,
            discount_formatted: "$0.00".to_string(),
            tax_formatted: "$1.00".to_string(),
            total_formatted: "$999.00".to_string(),
            payment_method: "CASH".to_string(),
            open_cash_drawer: true,
        };

        let bytes = build_escpos_receipt(&payload);
        assert!(bytes.len() <= MAX_RECEIPT_BYTES);
        assert!(bytes.starts_with(ESC_INIT));
        assert!(bytes.ends_with(DRAWER_KICK_PULSE));
        let lossy = String::from_utf8_lossy(&bytes);
        assert!(lossy.contains("remaining items truncated"));

        // Tighter byte budget still caps output and preserves PAPER_CUT + DRAWER_KICK_PULSE
        let tight = build_escpos_receipt_with_limit(&payload, 2048);
        assert!(tight.len() <= 2048);
        assert!(tight.ends_with(DRAWER_KICK_PULSE));
        let cut_plus_kick = [PAPER_CUT, DRAWER_KICK_PULSE].concat();
        assert!(tight.ends_with(&cut_plus_kick));
    }

    #[test]
    fn clamps_wide_unicode_and_small_column_widths_without_overflow() {
        assert_eq!(truncate_display_width("ABC", 0), "");
        assert_eq!(truncate_display_width("\u{0301}A", 0), "");
        assert_eq!(truncate_display_width("🛒ABC", 3), "🛒A");
        assert_eq!(truncate_display_width("🛒", 1), "");

        for cols in [0usize, 1, 2, 4, 12, 48] {
            let row = format_receipt_row("1x 🛒商品\u{0301}測試名称", "$123.45", cols);
            let line = row.trim_end_matches('\n');
            let display_cols: usize = line.chars().map(char_display_width).sum();
            assert!(
                display_cols <= cols,
                "display_cols={display_cols} exceeded cols={cols} for row={row:?}"
            );
        }
    }
}
