export class ApiError extends Error {
  constructor(message, code = 'request_failed', retryAfter = null) {
    super(message)
    this.code = code
    this.retryAfter = retryAfter
  }
}

export async function api(path, options = {}) {
  let response
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new ApiError(
      'Cannot reach the backend. Start the Python server and try again.',
      'offline',
    )
  }
  let data
  try {
    data = await response.json()
  } catch {
    throw new ApiError(
      'The server returned an unexpected response. Check that the backend is running.',
      'invalid_response',
    )
  }
  if (!response.ok)
    throw new ApiError(
      data.error?.message || 'The request could not be completed.',
      data.error?.code,
      data.error?.retry_after,
    )
  return data
}

export function uploadFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/documents')
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText)
        if (xhr.status >= 200 && xhr.status < 300) resolve(data)
        else reject(new ApiError(data.error?.message || 'Upload failed.', data.error?.code))
      } catch {
        reject(new ApiError('The upload response could not be read.'))
      }
    }
    xhr.onerror = () =>
      reject(new ApiError('Upload failed. Check that the backend is running.', 'offline'))
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

export const fileUrl = (id, page = 1) =>
  `/api/documents/${encodeURIComponent(id)}/file#page=${page}`
