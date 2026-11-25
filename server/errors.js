'use strict';
const { ValidationError } = require('./domain/validation');

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

const notFound = (what = 'Élément') => new HttpError(404, `${what} introuvable.`);
const badRequest = (message, extra) => new HttpError(400, message, extra);
const conflict = (message, extra) => new HttpError(409, message, extra);

module.exports = { HttpError, ValidationError, notFound, badRequest, conflict };
