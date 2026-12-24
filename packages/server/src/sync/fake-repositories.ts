import type { IssueProvider } from "../providers/types.ts";
import type { FakeProvider } from "./fake-provider.ts";

type Routed = { connection?: { repo: string }; repo?: string };

/** One provider over several fake repositories, each call answered by the one its connection names. */
export function fakeRepositories(fakes: Record<string, FakeProvider>): IssueProvider {
  const base = Object.values(fakes)[0]?.provider;
  if (!base) throw new Error("fakeRepositories needs at least one repository.");
  const pick = (arg: unknown) => {
    const routed = (arg ?? {}) as Routed;
    const repo = routed.connection?.repo ?? routed.repo;
    if (repo === undefined) return base;
    const fake = fakes[repo];
    if (!fake) throw new Error(`No fake repository ${repo}.`);
    return fake.provider;
  };
  return new Proxy(base, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== "function") return value;
      return (arg: unknown) => {
        const provider = pick(arg);
        const method: unknown = Reflect.get(provider, name);
        return typeof method === "function" ? method.call(provider, arg) : undefined;
      };
    },
  });
}
