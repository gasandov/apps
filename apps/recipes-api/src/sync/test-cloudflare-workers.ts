/** Test only: stands in for the module of the same name in Cloudflare's runtime. */
export class DurableObject {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: unknown,
  ) {}
}
