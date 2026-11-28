interface Env {
  BACKEND: {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  };
}

export const onRequest = async (context: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  const forwardReq = new Request(context.request, { redirect: 'manual' });
  return context.env.BACKEND.fetch(forwardReq);
};
