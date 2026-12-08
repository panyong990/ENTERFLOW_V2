const errors = {
  VALIDATION_ERROR: [400, 'Invalid request.'],
  NOT_FOUND: [404, 'Client was not found.'],
  FORBIDDEN: [403, 'Client profile access is not permitted.'],
  CONFLICT: [409, 'Client information changed. Refresh before saving.'],
  WRITE_OUTCOME_UNKNOWN: [503, 'Save outcome is uncertain. Reload the client profile before retrying.'],
  SERVICE_UNAVAILABLE: [503, 'Sales client service is temporarily unavailable.']
};

export function createSalesClientsController({ service }) {
  return operation => async (request, response) => {
    try {
      const result = operation === 'list'
        ? await service.list(request.query)
        : operation === 'readNotes'
          ? await service.readNotes(request.auth, request.params.id)
          : operation === 'updateNotes'
            ? await service.updateNotes(request.auth, request.params.id, request.body)
            : operation === 'updateProfile'
          ? await service.updateProfile(
              request.auth, request.params.id, request.body
            )
          : await service.detail(request.params.id);
      if (result?.success === true) return response.status(200).json({ success: true, data: result.data });
      const [status, message] = errors[result?.code] ?? errors.SERVICE_UNAVAILABLE;
      return response.status(status).json({
        success: false,
        code: result?.code ?? 'SERVICE_UNAVAILABLE',
        message,
        ...(result?.code === 'VALIDATION_ERROR' ? { errors: result.errors } : {})
      });
    } catch {
      return response.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: errors.SERVICE_UNAVAILABLE[1] });
    }
  };
}
