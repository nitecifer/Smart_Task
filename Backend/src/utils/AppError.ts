// A custom error that carries an HTTP status code.
// The error handler middleware turns it into a JSON response.
export class AppError extends Error {
  statusCode: number;
  // Optional message per form field, sent as "errors" like validation errors.
  errors?: Record<string, string>;

  constructor(statusCode: number, message: string, errors?: Record<string, string>) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

// Named errors, so services read like plain English:
//   throw new ConflictError("Email already taken")

// 400: the request makes sense as JSON, but breaks a business rule.
export class BadRequestError extends AppError {
  constructor(message: string, errors?: Record<string, string>) {
    super(400, message, errors);
  }
}

// 401: we don't know who you are (no cookie, or the token is bad).
export class UnauthorizedError extends AppError {
  constructor(message = "Not authenticated") {
    super(401, message);
  }
}

// 403: we know who you are, and your role doesn't allow this.
export class ForbiddenError extends AppError {
  constructor(message = "You don't have permission to do this") {
    super(403, message);
  }
}

// 404: it doesn't exist, OR you aren't allowed to know it exists.
// (Returning 403 for someone else's project would confirm it's there.)
export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, errors?: Record<string, string>) {
    super(409, message, errors);
  }
}
