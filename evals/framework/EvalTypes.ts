export interface EvalCase {
  id: string;
  description: string;
  tags?: string[];
  prompt: string;
  input: Record<string, unknown>;
  graders: EvalGrader[];
}

export interface EvalGradeResult {
  name: string;
  pass: boolean;
  score?: number;
  skipped?: boolean;
  reason?: string;
}

export interface SyncEvalGrader {
  name: string;
  grade(output: string, evalCase: Omit<EvalCase, "graders">): EvalGradeResult;
}

export interface EvalGrader {
  name: string;
  grade(
    output: string,
    evalCase: Omit<EvalCase, "graders">,
  ): EvalGradeResult | Promise<EvalGradeResult>;
}

export interface EvalSuite {
  name: string;
  cases: EvalCase[];
}

export interface EvalCaseReport {
  id: string;
  pass: boolean;
  score: number;
  output: string;
  error?: string;
  checks: EvalGradeResult[];
}

export interface EvalSuiteReport {
  suite: string;
  total: number;
  passed: number;
  avgScore: number;
  cases: EvalCaseReport[];
}

export interface EvalComparison {
  passDelta: number;
  scoreDelta: number;
  regressions: string[];
  improvements: string[];
}
