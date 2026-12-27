// Lets async route handlers throw: the error reaches the handler in index.js.
export const route = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

// throw new HttpError(400, 'missing_name')
export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export const now = () => new Date().toISOString();
