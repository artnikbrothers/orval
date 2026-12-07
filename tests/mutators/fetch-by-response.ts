// Mutators picked per operation from the declared responses.
export const blobFetch = async <T>(
  url: string,
  options: RequestInit,
): Promise<T> => {
  const response = await fetch(url, options);
  return { status: response.status, data: await response.blob() } as T;
};

export const headersFetch = async <T>(
  url: string,
  options: RequestInit,
): Promise<T> => {
  const response = await fetch(url, options);
  return {
    status: response.status,
    data: (await response.json()) as unknown,
    headers: response.headers,
  } as T;
};
