import { describe, expect, it, vi } from "vitest";
import {
  createOpenAiJudge,
  llmJudgeGrader,
  markdownStyleGrader,
  mustMentionGrader,
  mustNotContainGrader,
  nonEmptyGrader,
  notCopyingTitleGrader,
  noUnexpandedPlaceholdersGrader,
  parseJudgeJson,
  steComplianceGrader,
  wordCountGrader,
} from "../../evals/framework/Graders";
import { compareReports, runEvalSuite } from "../../evals/framework/Runner";
import { createAllEvalSuites } from "../../evals/suites/GoldenSuites";
import { createSummarySuite } from "../../evals/suites/SummarySuite";

describe("Eval Graders", () => {
  it("NoUnexpandedPlaceholdersGrader_AllKnownTokensIncludingInstructionsAndRating_DetectsLeaks", () => {
    // Arrange (regression for B10)
    const grader = noUnexpandedPlaceholdersGrader();
    const ctx = { id: "c1", description: "test", prompt: "p", input: {} };

    // Act & Assert
    expect(grader.grade("Clean output.", ctx).pass).toBe(true);
    expect(grader.grade("Oops {instructions} leaked.", ctx).pass).toBe(false);
    expect(grader.grade("Oops {language} leaked.", ctx).pass).toBe(false);
    expect(grader.grade("Oops {rating} leaked.", ctx).pass).toBe(false);
    expect(grader.grade("Oops {score} leaked.", ctx).pass).toBe(false);
  });

  it("DeterministicGraders_NormalAndViolatingOutputs_EvaluateAccurately", () => {
    // Arrange
    const ctx = {
      id: "c1",
      description: "test",
      prompt: "p",
      input: { title: "Deep Modules Work" },
    };

    // Act & Assert
    expect(nonEmptyGrader().grade("hello", ctx).pass).toBe(true);
    expect(nonEmptyGrader().grade("   ", ctx).pass).toBe(false);

    expect(wordCountGrader({ min: 2, max: 5 }).grade("one two three", ctx).pass).toBe(true);
    expect(wordCountGrader({ max: 2 }).grade("one two three", ctx).pass).toBe(false);

    expect(markdownStyleGrader("bullets", 2).grade("- First\n- Second", ctx).pass).toBe(true);
    expect(markdownStyleGrader("bullets", 3).grade("- First\n- Second", ctx).pass).toBe(false);
    expect(markdownStyleGrader("prose").grade("Clean prose paragraph.", ctx).pass).toBe(true);
    expect(markdownStyleGrader("prose").grade("- Bullet not allowed", ctx).pass).toBe(false);

    expect(notCopyingTitleGrader().grade("Deep Modules Work", ctx).pass).toBe(false);
    expect(notCopyingTitleGrader().grade("Small interfaces hide complexity well.", ctx).pass).toBe(
      true,
    );

    expect(mustMentionGrader([["cache", "lru"]]).grade("Uses LRU eviction.", ctx).pass).toBe(true);
    expect(mustMentionGrader([["cache", "lru"]]).grade("No match.", ctx).pass).toBe(false);

    expect(mustNotContainGrader(["secret"]).grade("Safe text.", ctx).pass).toBe(true);
    expect(mustNotContainGrader(["secret"]).grade("Leaked SECRET.", ctx).pass).toBe(false);
  });

  it("SteComplianceGrader_ShortActiveVsContractionsAndIdioms_EnforcesSteRules", () => {
    // Arrange
    const grader = steComplianceGrader();
    const ctx = { id: "ste", description: "ste", prompt: "p", input: {} };

    // Act
    const clean = grader.grade(
      "The cache stores fifteen digests. It uses `running_code` when needed.",
      ctx,
    );
    const violation = grader.grade(
      "Don't boil the ocean while running and building and testing everything.",
      ctx,
    );

    // Assert
    expect(clean.pass).toBe(true);
    expect(violation.pass).toBe(false);
  });

  it("ParseJudgeJson_ReasonFirstOutputWithInflatedOverall_CapsOverallAtAverage", () => {
    // Arrange
    const raw =
      '```json\n{"findings":["Good"],"scores":{"accuracy":60,"clarity":80},"overall":95}\n```';

    // Act
    const parsed = parseJudgeJson(raw);

    // Assert: avg(60, 80) = 70 < 95, so capped at 70
    expect(parsed).toEqual({
      findings: ["Good"],
      scores: { accuracy: 60, clarity: 80 },
      overall: 70,
    });
  });

  it("LlmJudgeGrader_NoJudgeEndpoint_SkipsCleanlyWithoutFailure", async () => {
    // Arrange
    const grader = llmJudgeGrader({ rubric: "Check accuracy" });
    const ctx = { id: "j1", description: "judge", prompt: "p", input: {} };

    // Act
    const result = await grader.grade("Answer", ctx);

    // Assert
    expect(result.pass).toBe(true);
    expect(result.skipped).toBe(true);
  });
});

describe("Eval Runner and SummarySuite", () => {
  it("RunEvalSuite_MockedExecutorAndCompareReports_ComputesScoresAndDeltas", async () => {
    // Arrange
    const suite = createSummarySuite();
    expect(suite.cases).toHaveLength(16);

    // Act
    const baseline = await runEvalSuite(suite, {
      filter: "key-points-short",
      execute: async () => "- Main point one.\n- Point two.\n- Point three.\n- Point four.",
    });
    const regressed = await runEvalSuite(suite, {
      filter: "key-points-short",
      execute: async () => "",
    });
    const diff = compareReports(baseline, regressed);

    // Assert
    expect(baseline.total).toBe(1);
    expect(baseline.passed).toBe(1);
    expect(regressed.passed).toBe(0);
    expect(diff.passDelta).toBe(-1);
    expect(diff.regressions).toEqual(["key-points-short"]);
  });

  it("CreateAllEvalSuitesAndOpenAiJudge_AllSixSuites_ExposeDeterministicCasesAndLowTempJudge", async () => {
    // Arrange
    const suites = createAllEvalSuites();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  findings: ["Clear and grounded"],
                  scores: { accuracy: 85, clarity: 85 },
                  overall: 85,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const judge = createOpenAiJudge(
      { url: "http://127.0.0.1:11434/v1", model: "judge-model", apiKey: "" },
      fetchMock,
    );

    // Act
    const chatReport = await runEvalSuite(suites.chat, {
      execute: async () => "The LRU cache keeps 15 digests.",
    });
    const scoreReport = await runEvalSuite(suites.score, {
      execute: async (_prompt, caseId) =>
        JSON.stringify(
          caseId === "score-high-signal"
            ? {
                signals: ["Primary benchmark"],
                summary: "Measured cold starts.",
                dimensions: {
                  headlineAlignment: 90,
                  evidenceSpecificity: 90,
                  reasoningBalance: 85,
                },
                overall: 88,
              }
            : {
                signals: ["No data"],
                summary: "Pure hype.",
                dimensions: {
                  headlineAlignment: 15,
                  evidenceSpecificity: 10,
                  reasoningBalance: 20,
                },
                overall: 15,
              },
        ),
    });
    const judged = await llmJudgeGrader({ rubric: "Check clarity", judge }).grade("Good summary", {
      id: "j",
      description: "judge",
      prompt: "p",
      input: {},
    });

    // Assert
    expect(Object.keys(suites).sort()).toEqual([
      "chat",
      "golden",
      "golden-holdout",
      "golden-train",
      "score",
      "summary",
    ]);
    expect(suites.golden.cases.length).toBe(
      suites["golden-train"].cases.length + suites["golden-holdout"].cases.length,
    );
    expect(chatReport.passed).toBe(chatReport.total);
    expect(scoreReport.passed).toBe(scoreReport.total);
    expect(judged.pass).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).temperature).toBe(0.1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(false);
  });
});
