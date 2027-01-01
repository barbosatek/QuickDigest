export interface BuildLevelConfig {
  name: string;
  command: string;
  required: boolean;
}

export interface BuildGateConfig {
  unit: BuildLevelConfig;
  levels: BuildLevelConfig[];
  buildCommand: string;
}

export interface CommandExecutionResult {
  exitCode: number;
  stdout?: string;
  stderr?: string;
  notFound?: boolean;
}

export interface BuildGateResult {
  exitCode: number;
  messages: string[];
}

export function validateBuildConfig(config: unknown): string[];
export function runBuildGate(
  config: unknown,
  executeCommand: (command: string) => CommandExecutionResult,
): BuildGateResult;
