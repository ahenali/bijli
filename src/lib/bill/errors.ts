/** Shared error/stage types for the on-device bill fetchers. */

export type BillStage = "connecting" | "reading" | "loading-captcha" | "verifying";

export type BillFetchErrorKind =
  | "invalid"
  | "notfound"
  | "blocked"
  | "upstream"
  | "network"
  | "timeout"
  | "cancelled";

export class BillFetchError extends Error {
  kind: BillFetchErrorKind;
  status: number;

  constructor(kind: BillFetchErrorKind, message: string, status = 502) {
    super(message);
    this.name = "BillFetchError";
    this.kind = kind;
    this.status = status;
  }
}
