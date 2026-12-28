import { get } from 'node:http';

/**
 * Test only: a person's browser going to an address, which doesn't follow redirects. Not `fetch`, as
 * that one always tells the server that nobody is going to a page.
 */
export function goTo(address: URL, headers: Readonly<Record<string, string>> = {}) {
  const sent = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', ...headers };
  return new Promise<Response>((resolve, reject) => {
    get(address, { headers: sent }, async (answer) => {
      const got = new Headers();
      Object.entries(answer.headersDistinct).forEach(([name, values = []]) =>
        values.forEach((value) => got.append(name, value)),
      );
      const text = (await answer.toArray()).join('');
      resolve(new Response(text, { status: answer.statusCode, headers: got }));
    }).on('error', reject);
  });
}
