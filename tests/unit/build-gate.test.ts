import { describe, expect, it } from "vitest";
import { runBuildGate } from "../../scripts/build-gate.mjs";

interface FakeResult {
  exitCode: number;
  stdout?: string;
  stderr?: string;
  notFound?: boolean;
}

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    unit: { name: "Unit", command: "pnpm test:unit", required: true },
    levels: [
      { name: "Integration", command: "pnpm test:integration", required: true },
      { name: "Browser", command: "pnpm test:browser", required: true },
      { name: "Evals", command: "pnpm test:evals", required: false },
    ],
    buildCommand: "pnpm compile",
    ...overrides,
  };
}

describe("runBuildGate", () => {
  it("RunBuildGate_AllRequiredLevelsPass_RunsInOrderAndBuildsOnce", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      return { exitCode: 0, stdout: "5 passed" };
    };

    // Act
    const result = runBuildGate(makeConfig(), execute);

    // Assert
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([
      "pnpm test:unit",
      "pnpm test:integration",
      "pnpm test:browser",
      "pnpm compile",
    ]);
    expect(result.messages.some((m) => m.includes("Skipped optional level: Evals"))).toBe(true);
  });

  it("RunBuildGate_RequiredLevelFails_StopsImmediatelyWithoutBuilding", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      if (cmd === "pnpm test:integration") {
        return { exitCode: 2, stderr: "assertion failed" };
      }
      return { exitCode: 0, stdout: "5 passed" };
    };

    // Act
    const result = runBuildGate(makeConfig(), execute);

    // Assert
    expect(result.exitCode).toBe(2);
    expect(calls).toEqual(["pnpm test:unit", "pnpm test:integration"]);
    expect(result.messages.some((m) => m.includes("Failed required level: Integration"))).toBe(
      true,
    );
  });

  it("RunBuildGate_OptionalLevelWouldFail_SkipsAndBuildsSuccessfully", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      if (cmd === "pnpm test:evals") {
        return { exitCode: 1, stderr: "network error" };
      }
      return { exitCode: 0, stdout: "3 passed" };
    };

    // Act
    const result = runBuildGate(makeConfig(), execute);

    // Assert
    expect(result.exitCode).toBe(0);
    expect(calls).not.toContain("pnpm test:evals");
    expect(calls).toContain("pnpm compile");
  });

  it("RunBuildGate_AdditionalRequiredLevel_RunsInConfiguredPosition", () => {
    // Arrange
    const calls: string[] = [];
    const config = makeConfig({
      levels: [
        { name: "Integration", command: "pnpm test:integration", required: true },
        { name: "Security", command: "pnpm test:security", required: true },
        { name: "Browser", command: "pnpm test:browser", required: true },
      ],
    });
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      return { exitCode: 0, stdout: "1 passed" };
    };

    // Act
    const result = runBuildGate(config, execute);

    // Assert
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([
      "pnpm test:unit",
      "pnpm test:integration",
      "pnpm test:security",
      "pnpm test:browser",
      "pnpm compile",
    ]);
  });

  it("RunBuildGate_MissingOrInvalidConfig_ExitsNonZeroWithoutBuilding", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      return { exitCode: 0 };
    };

    // Act
    const missing = runBuildGate(null, execute);
    const dupes = runBuildGate(
      makeConfig({
        levels: [
          { name: "Integration", command: "pnpm a", required: true },
          { name: "Integration", command: "pnpm b", required: true },
        ],
      }),
      execute,
    );

    // Assert
    expect(missing.exitCode).toBe(1);
    expect(dupes.exitCode).toBe(1);
    expect(dupes.messages.some((m) => m.includes("Duplicate test level name"))).toBe(true);
    expect(calls).toEqual([]);
  });

  it("RunBuildGate_UnitLevelOptionalOrBlank_ExitsNonZeroWithoutBuilding", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      return { exitCode: 0 };
    };

    // Act
    const optionalUnit = runBuildGate(
      makeConfig({ unit: { name: "Unit", command: "pnpm test:unit", required: false } }),
      execute,
    );
    const blankUnit = runBuildGate(
      makeConfig({ unit: { name: "Unit", command: "<unit test command>", required: true } }),
      execute,
    );

    // Assert
    expect(optionalUnit.exitCode).toBe(1);
    expect(blankUnit.exitCode).toBe(1);
    expect(calls).toEqual([]);
  });

  it("RunBuildGate_MissingCommandOrTool_NamesLevelAndExitsNonZero", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      if (cmd === "pnpm test:browser") {
        return { exitCode: 127, notFound: true };
      }
      return { exitCode: 0, stdout: "2 passed" };
    };

    // Act
    const result = runBuildGate(makeConfig(), execute);

    // Assert
    expect(result.exitCode).toBe(1);
    expect(calls).toEqual(["pnpm test:unit", "pnpm test:integration", "pnpm test:browser"]);
    expect(result.messages.some((m) => m.includes("Browser") && m.includes("unavailable"))).toBe(
      true,
    );
  });

  it("RunBuildGate_ZeroTestsDetected_NamesLevelAndExitsNonZero", () => {
    // Arrange
    const calls: string[] = [];
    const execute = (cmd: string): FakeResult => {
      calls.push(cmd);
      if (cmd === "pnpm test:integration") {
        return { exitCode: 0, stdout: "No test files found" };
      }
      return { exitCode: 0, stdout: "4 passed" };
    };

    // Act
    const result = runBuildGate(makeConfig(), execute);

    // Assert
    expect(result.exitCode).toBe(1);
    expect(calls).toEqual(["pnpm test:unit", "pnpm test:integration"]);
    expect(result.messages.some((m) => m.includes("Integration") && m.includes("zero tests"))).toBe(
      true,
    );
  });
});
