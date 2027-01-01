const PLACEHOLDER_PATTERN = /<[^>]+>/;
const ZERO_TESTS_PATTERNS = [
  /no test files found/i,
  /0 tests? found/i,
  /tests?\s+0\s+passed/i,
  /no tests found/i,
];

function isBlankOrPlaceholder(command) {
  return typeof command !== "string" || command.trim() === "" || PLACEHOLDER_PATTERN.test(command);
}

function detectedZeroTests(stdout, stderr) {
  const combined = `${stdout ?? ""}\n${stderr ?? ""}`;
  return ZERO_TESTS_PATTERNS.some((pattern) => pattern.test(combined));
}

export function validateBuildConfig(config) {
  if (!config || typeof config !== "object") {
    return ["Missing or invalid build-levels.json configuration."];
  }

  const errors = [];
  if (!config.unit || typeof config.unit !== "object") {
    errors.push("Unit test level is missing from configuration.");
  } else {
    if (config.unit.required !== true) {
      errors.push("Unit test level cannot be optional or disabled.");
    }
    if (isBlankOrPlaceholder(config.unit.command)) {
      errors.push("Unit test command is unset or contains a placeholder.");
    }
  }

  if (!Array.isArray(config.levels)) {
    errors.push("Configuration 'levels' must be an array.");
  } else {
    const seen = new Set();
    if (config.unit?.name) {
      seen.add(String(config.unit.name).trim().toLowerCase());
    }
    for (const level of config.levels) {
      if (!level || typeof level !== "object") {
        errors.push("Invalid test level entry in configuration.");
        continue;
      }
      const name = typeof level.name === "string" ? level.name.trim() : "";
      if (!name) {
        errors.push("Every test level must have a non-empty name.");
        continue;
      }
      const key = name.toLowerCase();
      if (seen.has(key)) {
        errors.push(`Duplicate test level name: ${name}.`);
      }
      seen.add(key);

      if (typeof level.required !== "boolean") {
        errors.push(`Invalid required setting for level ${name}: must be boolean.`);
      }
      if (level.required === true && isBlankOrPlaceholder(level.command)) {
        errors.push(`Required level ${name} has an unset or placeholder command.`);
      }
    }
  }

  if (isBlankOrPlaceholder(config.buildCommand)) {
    errors.push("Build command is unset or contains a placeholder.");
  }

  return errors;
}

export function runBuildGate(config, executeCommand) {
  const messages = [];
  const configErrors = validateBuildConfig(config);
  if (configErrors.length > 0) {
    for (const err of configErrors) {
      messages.push(`Configuration error: ${err}`);
    }
    return { exitCode: 1, messages };
  }

  const orderedLevels = [
    { name: config.unit.name || "Unit", command: config.unit.command, required: true },
    ...config.levels,
  ];

  for (const level of orderedLevels) {
    if (!level.required) {
      messages.push(`Skipped optional level: ${level.name}.`);
      continue;
    }

    messages.push(`Running required level: ${level.name} (${level.command})`);
    const result = executeCommand(level.command);

    if (result.notFound) {
      messages.push(
        `Failed required level: ${level.name} — command or tool unavailable (${level.command}).`,
      );
      return { exitCode: 1, messages };
    }

    if (detectedZeroTests(result.stdout, result.stderr)) {
      messages.push(`Failed required level: ${level.name} — zero tests detected.`);
      return { exitCode: 1, messages };
    }

    if (result.exitCode !== 0) {
      messages.push(`Failed required level: ${level.name} (exit code ${result.exitCode}).`);
      return { exitCode: result.exitCode || 1, messages };
    }

    messages.push(`Passed required level: ${level.name}.`);
  }

  messages.push(`Running build command: ${config.buildCommand}`);
  const buildResult = executeCommand(config.buildCommand);
  if (buildResult.notFound) {
    messages.push(`Build failed — command or tool unavailable (${config.buildCommand}).`);
    return { exitCode: 1, messages };
  }
  if (buildResult.exitCode !== 0) {
    messages.push(`Build failed (exit code ${buildResult.exitCode}).`);
    return { exitCode: buildResult.exitCode || 1, messages };
  }

  messages.push("Build succeeded.");
  return { exitCode: 0, messages };
}
