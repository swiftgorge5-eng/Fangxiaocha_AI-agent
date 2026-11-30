/** 报告里的现场核实项。旧报告可能带 risk/pending，示例报告可能没有 type。 */
export interface VerificationObservation {
  type?: string;
  title?: string;
  phenomenon?: string;
  limitation?: string;
  advice?: string;
  photoIndex?: number;
}

/**
 * 首页摘要、现场清单和完整报告共用这一份选取逻辑。
 * 新报告的 unknown 已移到 limitations；旧报告的 observations 保持原有计入口径。
 */
export function verificationObservations(
  report: { observations?: unknown } | null | undefined,
): VerificationObservation[] {
  const observations = Array.isArray(report?.observations) ? report.observations : [];
  return observations.filter((item): item is VerificationObservation =>
    Boolean(item) && typeof item === "object" && (item as VerificationObservation).type !== "unassessable");
}
