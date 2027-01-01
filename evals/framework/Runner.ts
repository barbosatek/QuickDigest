import type {
  EvalCaseReport,
  EvalComparison,
  EvalGradeResult,
  EvalSuite,
  EvalSuiteReport,
} from "./EvalTypes";

export interface RunEvalOptions {
  filter?: string;
  execute: (prompt: string, caseId: string) => Promise<string>;
}

function scoreFromChecks(checks: EvalGradeResult[]): number {
  const judge = checks.find((c) => c.name === "judge:overall" && typeof c.score === "number");
  if (judge && typeof judge.score === "number") {
    return judge.score;
  }
  const scored = checks.filter((c) => !c.skipped && typeof c.score === "number");
  if (scored.length === 0) {
    return 100;
  }
  return Math.round(scored.reduce((sum, c) => sum + (c.score ?? 0), 0) / scored.length);
}

export async function runEvalSuite(
  suite: EvalSuite,
  options: RunEvalOptions,
): Promise<EvalSuiteReport> {
  const needle = options.filter?.toLowerCase();
  const selected = needle
    ? suite.cases.filter(
        (c) =>
          c.id.toLowerCase().includes(needle) ||
          c.description.toLowerCase().includes(needle) ||
          (c.tags ?? []).some((t) => t.toLowerCase().includes(needle)),
      )
    : suite.cases;

  const caseReports: EvalCaseReport[] = [];
  for (const evalCase of selected) {
    try {
      const output = await options.execute(evalCase.prompt, evalCase.id);
      const checks: EvalGradeResult[] = [];
      for (const grader of evalCase.graders) {
        checks.push(await grader.grade(output, evalCase));
      }
      const pass = checks.every((c) => c.pass);
      caseReports.push({
        id: evalCase.id,
        pass,
        score: scoreFromChecks(checks),
        output,
        checks,
      });
    } catch (error) {
      caseReports.push({
        id: evalCase.id,
        pass: false,
        score: 0,
        output: "",
        error: error instanceof Error ? error.message : String(error),
        checks: [],
      });
    }
  }

  const passed = caseReports.filter((r) => r.pass).length;
  const avgScore =
    caseReports.length === 0
      ? 0
      : Math.round(caseReports.reduce((sum, r) => sum + r.score, 0) / caseReports.length);

  return {
    suite: suite.name,
    total: caseReports.length,
    passed,
    avgScore,
    cases: caseReports,
  };
}

export function compareReports(
  baseline: EvalSuiteReport,
  candidate: EvalSuiteReport,
): EvalComparison {
  const baseById = new Map(baseline.cases.map((c) => [c.id, c]));
  const regressions: string[] = [];
  const improvements: string[] = [];

  for (const cand of candidate.cases) {
    const prev = baseById.get(cand.id);
    if (!prev) continue;
    if (prev.pass && !cand.pass) {
      regressions.push(cand.id);
    } else if (!prev.pass && cand.pass) {
      improvements.push(cand.id);
    }
  }

  return {
    passDelta: candidate.passed - baseline.passed,
    scoreDelta: candidate.avgScore - baseline.avgScore,
    regressions,
    improvements,
  };
}
