import type { EvalSuite } from "../framework/EvalTypes";
import { createChatSuite } from "./ChatSuite";
import { createScoreSuite } from "./ScoreSuite";
import { createSummarySuite } from "./SummarySuite";

export function createGoldenTrainSuite(): EvalSuite {
  const summary = createSummarySuite();
  return {
    name: "golden-train",
    cases: summary.cases.slice(0, 8),
  };
}

export function createGoldenHoldoutSuite(): EvalSuite {
  const summary = createSummarySuite();
  return {
    name: "golden-holdout",
    cases: summary.cases.slice(8),
  };
}

export function createGoldenSuite(): EvalSuite {
  return {
    name: "golden",
    cases: [...createGoldenTrainSuite().cases, ...createGoldenHoldoutSuite().cases],
  };
}

export function createAllEvalSuites(): Record<string, EvalSuite> {
  return {
    summary: createSummarySuite(),
    chat: createChatSuite(),
    score: createScoreSuite(),
    golden: createGoldenSuite(),
    "golden-train": createGoldenTrainSuite(),
    "golden-holdout": createGoldenHoldoutSuite(),
  };
}
