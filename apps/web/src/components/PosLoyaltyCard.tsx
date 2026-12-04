import { useRef, useState } from "react";
import { formatMoney } from "@supermarket/shared/money";
import { Ticket, UserCheck, X } from "lucide-react";

export interface PosCustomer {
  id: string;
  phone: string;
  fullName: string;
  pointsBalance: number;
  rfmSegment: string;
}

export interface AppliedCoupon {
  id: string;
  code: string;
  discountCents: number;
  minBasketCents: number;
  customerId: string | null;
  rfmSegment?: string | null;
}

export function PosLoyaltyCard({
  attachedCustomer,
  customerLookupInput,
  customerResults,
  appliedCoupon,
  couponEligibleNow,
  couponInput,
  couponFeedback,
  validatingCoupon,
  simulatedOffline,
  onCustomerLookupInputChange,
  onLookupCustomer,
  onSelectCustomer,
  onDetachCustomer,
  onCouponInputChange,
  onApplyCoupon,
  onRemoveCoupon,
}: {
  attachedCustomer: PosCustomer | null;
  customerLookupInput: string;
  customerResults: PosCustomer[];
  appliedCoupon: AppliedCoupon | null;
  couponEligibleNow: boolean;
  couponInput: string;
  couponFeedback: string | null;
  validatingCoupon: boolean;
  simulatedOffline: boolean;
  onCustomerLookupInputChange: (val: string) => void;
  onLookupCustomer: () => void;
  onSelectCustomer: (customer: PosCustomer) => void;
  onDetachCustomer: () => void;
  onCouponInputChange: (val: string) => void;
  onApplyCoupon: () => void;
  onRemoveCoupon: () => void;
}) {
  const [memberOpen, setMemberOpen] = useState(false);
  const [couponOpen, setCouponOpen] = useState(false);
  const memberInputRef = useRef<HTMLInputElement>(null);
  const couponInputRef = useRef<HTMLInputElement>(null);

  const memberExpanded =
    memberOpen || Boolean(customerLookupInput.trim()) || customerResults.length > 0;
  const couponExpanded =
    couponOpen || Boolean(couponInput.trim()) || Boolean(couponFeedback);

  return (
    <div
      className="pos-loyalty-card"
      style={{
        border: "1px solid var(--border-hairline)",
        borderRadius: "var(--radius-md)",
        background: "var(--bg-subtle)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {(!attachedCustomer && !memberExpanded) || (!appliedCoupon && !couponExpanded) ? (
        <div className="pos-loyalty-toggles">
          {!attachedCustomer && !memberExpanded ? (
            <button
              id="pos-expand-member-btn"
              type="button"
              className="btn btn-sm"
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => {
                setMemberOpen(true);
                window.setTimeout(() => memberInputRef.current?.focus(), 0);
              }}
            >
              <UserCheck size={13} aria-hidden="true" /> + Member
            </button>
          ) : null}
          {!appliedCoupon && !couponExpanded ? (
            <button
              id="pos-expand-coupon-btn"
              type="button"
              className="btn btn-sm"
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => {
                setCouponOpen(true);
                window.setTimeout(() => couponInputRef.current?.focus(), 0);
              }}
            >
              <Ticket size={13} aria-hidden="true" /> + Coupon
            </button>
          ) : null}
        </div>
      ) : null}

      {attachedCustomer ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
            <UserCheck size={14} aria-hidden="true" style={{ color: "var(--accent-primary-ink)" }} />
            <strong>{attachedCustomer.fullName}</strong>
            <span className="tag tag-blue mono" style={{ fontSize: 11.5 }}>
              {attachedCustomer.pointsBalance} pts
            </span>
          </span>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Detach loyalty customer"
            onClick={() => {
              setMemberOpen(false);
              onDetachCustomer();
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ) : memberExpanded ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            ref={memberInputRef}
            id="pos-customer-lookup"
            aria-label="Loyalty customer phone or name"
            className="input pos-loyalty-input"
            style={{ padding: "5px 8px", flex: 1, minWidth: 0 }}
            placeholder="Loyalty phone or name..."
            value={customerLookupInput}
            onChange={(e) => onCustomerLookupInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
              e.preventDefault();
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
              onLookupCustomer();
            }}
          />
          <button
            id="pos-customer-lookup-btn"
            type="button"
            className="btn btn-sm"
            disabled={simulatedOffline || !customerLookupInput.trim()}
            onClick={onLookupCustomer}
          >
            Find
          </button>
          {customerResults.length === 0 ? (
            <button
              id="pos-collapse-member-btn"
              type="button"
              className="btn btn-sm"
              aria-label="Close member lookup"
              onClick={() => {
                setMemberOpen(false);
                onCustomerLookupInputChange("");
              }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {customerResults.length > 0 && !attachedCustomer && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {customerResults.map((c) => (
            <button
              key={c.id}
              type="button"
              className="btn btn-sm"
              style={{ justifyContent: "space-between", fontSize: 11.5 }}
              onClick={() => {
                setMemberOpen(false);
                onSelectCustomer(c);
              }}
            >
              <span>
                {c.fullName} ({c.phone})
              </span>
              <span className="mono">{c.pointsBalance} pts</span>
            </button>
          ))}
        </div>
      )}

      {appliedCoupon ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Ticket
              size={14}
              aria-hidden="true"
              style={{ color: couponEligibleNow ? "var(--accent-primary-ink)" : "var(--accent-amber)" }}
            />
            <strong className="mono">{appliedCoupon.code}</strong>
            <span className={`tag ${couponEligibleNow ? "tag-green" : "tag-amber"} mono`} style={{ fontSize: 11.5 }}>
              {couponEligibleNow
                ? `-${formatMoney(appliedCoupon.discountCents)}`
                : appliedCoupon.rfmSegment && attachedCustomer?.rfmSegment !== appliedCoupon.rfmSegment
                  ? `Segment: ${appliedCoupon.rfmSegment}`
                  : appliedCoupon.customerId && appliedCoupon.customerId !== attachedCustomer?.id
                    ? "Member required"
                    : `Min ${formatMoney(appliedCoupon.minBasketCents)}`}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Remove coupon"
            onClick={() => {
              setCouponOpen(false);
              onRemoveCoupon();
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ) : couponExpanded ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            ref={couponInputRef}
            id="pos-coupon-input"
            aria-label="Loyalty coupon code"
            className="input mono pos-loyalty-input"
            style={{ padding: "5px 8px", flex: 1, minWidth: 0 }}
            placeholder="Coupon code (e.g., SAVE5-...)..."
            value={couponInput}
            onChange={(e) => onCouponInputChange(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
              e.preventDefault();
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
              onApplyCoupon();
            }}
          />
          <button
            id="pos-apply-coupon-btn"
            type="button"
            className="btn btn-sm"
            disabled={validatingCoupon || simulatedOffline || !couponInput.trim()}
            onClick={onApplyCoupon}
          >
            {validatingCoupon ? "..." : "Apply"}
          </button>
          {!couponFeedback ? (
            <button
              id="pos-collapse-coupon-btn"
              type="button"
              className="btn btn-sm"
              aria-label="Close coupon entry"
              onClick={() => {
                setCouponOpen(false);
                onCouponInputChange("");
              }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {couponFeedback && (
        <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }} role="status">
          {couponFeedback}
        </div>
      )}
    </div>
  );
}
