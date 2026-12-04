import { apiGet, apiPost } from "../../api";
import type {
  ActiveComponentOverride,
  AnnotationItem,
  EditableComponentDefinition,
  ProposalGenerationMode,
  VisualEditProposalRecord,
  VisualEditRevisionRecord,
  VisualEditScope,
  VisualEditSessionRecord,
} from "../../types/aiVisualEditor";

const BASE = "/api/v1/ai-visual-editor";

export const visualEditorApi = {
  getStatus(signal?: AbortSignal): Promise<{
    enabled: boolean;
    componentCount: number;
    configuredGemini?: boolean;
    configuredModelRouter: boolean;
    activeOverrideCount: number;
  }> {
    return apiGet(`${BASE}/status`, signal);
  },

  getComponents(signal?: AbortSignal): Promise<{
    components: EditableComponentDefinition[];
    overrides: Record<string, ActiveComponentOverride>;
  }> {
    return apiGet(`${BASE}/components`, signal);
  },

  getOverrides(signal?: AbortSignal): Promise<{
    overrides: Record<string, ActiveComponentOverride>;
  }> {
    return apiGet(`${BASE}/overrides`, signal);
  },

  propose(input: {
    componentId: string;
    route: string;
    scope?: VisualEditScope;
    prompt: string;
    annotations?: AnnotationItem[];
    mode?: ProposalGenerationMode;
  }): Promise<{
    session: VisualEditSessionRecord;
    proposal: VisualEditProposalRecord;
  }> {
    return apiPost(`${BASE}/propose`, input);
  },

  getProposal(proposalId: string): Promise<{ proposal: VisualEditProposalRecord }> {
    return apiGet(`${BASE}/proposals/${encodeURIComponent(proposalId)}`);
  },

  refineProposal(
    proposalId: string,
    input: {
      prompt: string;
      annotations?: AnnotationItem[];
      mode?: ProposalGenerationMode;
    },
  ): Promise<{ proposal: VisualEditProposalRecord }> {
    return apiPost(`${BASE}/proposals/${encodeURIComponent(proposalId)}/refine`, input);
  },

  applyProposal(
    proposalId: string,
    baseRevision?: number,
  ): Promise<{
    revision: VisualEditRevisionRecord;
    previousRevisionId: string | null;
    overrides: Record<string, ActiveComponentOverride>;
  }> {
    return apiPost(
      `${BASE}/proposals/${encodeURIComponent(proposalId)}/apply`,
      baseRevision !== undefined ? { baseRevision } : {},
    );
  },

  discardProposal(proposalId: string): Promise<{ discarded: boolean }> {
    return apiPost(`${BASE}/proposals/${encodeURIComponent(proposalId)}/discard`, {});
  },

  listRevisions(
    componentId?: string,
    signal?: AbortSignal,
  ): Promise<{ revisions: VisualEditRevisionRecord[] }> {
    const qs = componentId ? `?componentId=${encodeURIComponent(componentId)}` : "";
    return apiGet(`${BASE}/revisions${qs}`, signal);
  },

  rollbackRevision(revisionId: string): Promise<{
    revision: VisualEditRevisionRecord;
    overrides: Record<string, ActiveComponentOverride>;
  }> {
    return apiPost(`${BASE}/revisions/${encodeURIComponent(revisionId)}/rollback`, {});
  },

  resetComponent(componentId: string): Promise<{
    revision: VisualEditRevisionRecord;
    overrides: Record<string, ActiveComponentOverride>;
  }> {
    return apiPost(`${BASE}/components/${encodeURIComponent(componentId)}/reset`, {});
  },
};
