const errors = {
  VALIDATION_ERROR: [400, 'Invalid client directory request.'],
  NOT_FOUND: [404, 'Client was not found.'],
  SERVICE_UNAVAILABLE: [503, 'Owner client records are temporarily unavailable.']
};

export function createOwnerClientsController(read) {
  return async (request, response) => {
    try {
      const result = await read(request);
      if (result?.success === true) return response.json(result);
      const code = Object.hasOwn(errors, result?.code) ? result.code : 'SERVICE_UNAVAILABLE';
      const [status, message] = errors[code];
      return response.status(status).json({ success: false, code, message,
        ...(code === 'VALIDATION_ERROR' && result.errors ? { errors: result.errors } : {})
      });
    } catch {
      return response.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: errors.SERVICE_UNAVAILABLE[1] });
    }
  };
}
