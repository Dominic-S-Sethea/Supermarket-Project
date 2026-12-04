export type {
  ActiveComponentOverride,
  AnnotationItem,
  AnnotationKind,
  AnnotationPoint,
  ComponentPropsMap,
  EditableComponentDefinition,
  PatchOpType,
  PatchOperation,
  ProposalGenerationMode,
  VisualEditProposalRecord,
  VisualEditRevisionRecord,
  VisualEditScope,
  VisualEditSessionRecord,
  VisualEditSourceProvider,
  VisualEditType,
  VisualEditorComponentCategory,
  VisualPropertySchema,
  VisualPropertyType,
} from "@supermarket/shared/dtos";

export type ExecutionMode = "preview_approve" | "auto_apply";
export type EditorInteractionMode = "select" | "annotate" | "browse";
