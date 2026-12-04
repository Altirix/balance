/** One validation problem in a 400 response: the field path and a short reason. */
export interface ErrorIssue {
  path: (string | number)[];
  message: string;
}

/** JSON error body of every non-2xx API response. */
export interface ErrorBody {
  error: { code: string; message: string; issues?: ErrorIssue[] };
}

/** Builds an error body. Callers never put request data or secrets in `message`. */
export function errorBody(code: string, message: string, issues?: ErrorIssue[]): ErrorBody {
  return issues === undefined ? { error: { code, message } } : { error: { code, message, issues } };
}
