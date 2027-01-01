export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

export function userFacingMessage(error: unknown): string {
  if (error instanceof UserFacingError) {
    return error.message;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return "Stopped.";
  }
  if (error instanceof Error && error.name === "NotAllowedError") {
    return "Chrome needs a fresh click to start downloading the on-device AI model. Please click again.";
  }
  return "Something went wrong. Please try again.";
}
