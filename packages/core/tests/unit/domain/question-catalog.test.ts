import { describe, expect, it } from "vite-plus/test";
import {
  filterByTools,
  freshnessProblem,
  type CatalogCandidate,
  type QuestionCatalog,
  type QuestionType,
} from "../../../src/domain/question-catalog.js";

const EXPIRY = "2031-04-05T06:07:08.000Z";
const EXPIRY_MS = Date.parse(EXPIRY);

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const member of Object.values(value)) deepFreeze(member);
  return value;
}

function makeType(id: string, tool: string): QuestionType {
  return { id, tool } as QuestionType;
}

function makeCatalog(version: number, overrides: Partial<QuestionCatalog> = {}): QuestionCatalog {
  return {
    schema: "question-catalog/1",
    version,
    issued_at: "2031-01-01T00:00:00.000Z",
    expires_at: EXPIRY,
    topics: [],
    types: [],
    ...overrides,
  } as QuestionCatalog;
}

function candidate(
  version: number,
  payload: number[] = [7, 8, 9],
  expires = EXPIRY,
): CatalogCandidate {
  return {
    catalog: makeCatalog(version, { expires_at: expires }),
    payload: Uint8Array.from(payload),
  };
}

const freshClock = EXPIRY_MS - 5000;

describe("freshnessProblem: expiry", () => {
  it("At expiry: a clock equal to expires_at is expired", () => {
    const policy = { nowMs: EXPIRY_MS, floor: 1, cached: null };
    expect(freshnessProblem(candidate(5), policy)).toBe("expired");
  });

  it("Just before expiry: one millisecond earlier is fresh", () => {
    const policy = { nowMs: EXPIRY_MS - 1, floor: 1, cached: null };
    expect(freshnessProblem(candidate(5), policy)).toBeNull();
  });

  it("Issued in the future: issued_at is not compared with the clock", () => {
    const future = makeCatalog(5, {
      issued_at: new Date(freshClock + 86_400_000).toISOString(),
      expires_at: new Date(freshClock + 86_400_000 + 31_536_000_000).toISOString(),
    });
    const policy = { nowMs: freshClock, floor: 1, cached: null };
    expect(freshnessProblem({ catalog: future, payload: Uint8Array.of(1) }, policy)).toBeNull();
  });

  it("Unparseable expiry fails closed", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: null };
    expect(freshnessProblem(candidate(5, [7], "not-a-date"), policy)).toBe("expired");
    expect(freshnessProblem(candidate(5, [7], ""), policy)).toBe("expired");
  });

  it("Unparseable expiry fails closed: a non-finite clock is never fresh", () => {
    for (const nowMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(freshnessProblem(candidate(5), { nowMs, floor: 1, cached: null })).toBe("expired");
    }
  });

  it("Expired and below the floor: expiry is reported first", () => {
    const policy = { nowMs: EXPIRY_MS, floor: 4, cached: null };
    expect(freshnessProblem(candidate(3), policy)).toBe("expired");
  });
});

describe("freshnessProblem: anti-rollback", () => {
  it("Below the floor", () => {
    const policy = { nowMs: freshClock, floor: 4, cached: null };
    expect(freshnessProblem(candidate(3), policy)).toBe("rollback");
  });

  it("At the floor", () => {
    const policy = { nowMs: freshClock, floor: 4, cached: null };
    expect(freshnessProblem(candidate(4), policy)).toBeNull();
  });

  it("Below the cached version", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6) };
    expect(freshnessProblem(candidate(5), policy)).toBe("rollback");
  });

  it("Above the cached version: different bytes are accepted", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6, [1, 2, 3]) };
    expect(freshnessProblem(candidate(7, [4, 5, 6]), policy)).toBeNull();
  });

  it("Same version, other bytes", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6, [1, 2, 3]) };
    expect(freshnessProblem(candidate(6, [1, 2, 4]), policy)).toBe("rollback");
  });

  it("Same version, other bytes: a difference in the first byte", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6, [1, 2, 3]) };
    expect(freshnessProblem(candidate(6, [9, 2, 3]), policy)).toBe("rollback");
  });

  it("Same version, different length", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6, [1, 2, 3]) };
    expect(freshnessProblem(candidate(6, [1, 2, 3, 0]), policy)).toBe("rollback");
    expect(freshnessProblem(candidate(6, [1, 2]), policy)).toBe("rollback");
  });

  it("Same version, same bytes", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6, [1, 2, 3]) };
    expect(freshnessProblem(candidate(6, [1, 2, 3]), policy)).toBeNull();
  });

  it("Non-finite version fails closed: a NaN candidate version against a finite floor", () => {
    const policy = { nowMs: freshClock, floor: 4, cached: null };
    expect(freshnessProblem(candidate(Number.NaN), policy)).toBe("rollback");
  });

  it("Non-finite version fails closed: a NaN cached version with identical bytes", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(Number.NaN, [1, 2, 3]) };
    expect(freshnessProblem(candidate(6, [1, 2, 3]), policy)).toBe("rollback");
  });

  it("Non-safe-integer version fails closed: an Infinity candidate version", () => {
    const policy = { nowMs: freshClock, floor: 4, cached: null };
    expect(freshnessProblem(candidate(Number.POSITIVE_INFINITY), policy)).toBe("rollback");
  });

  it("Non-safe-integer version fails closed: an Infinity cached version", () => {
    const policy = {
      nowMs: freshClock,
      floor: 1,
      cached: candidate(Number.POSITIVE_INFINITY, [1, 2, 3]),
    };
    expect(freshnessProblem(candidate(6, [1, 2, 3]), policy)).toBe("rollback");
  });

  it("Non-safe-integer version fails closed: a -Infinity cached version", () => {
    const cached = candidate(Number.NEGATIVE_INFINITY, [1, 2, 3]);
    const policy = { nowMs: freshClock, floor: 1, cached };
    expect(freshnessProblem(candidate(6, [4, 5, 6]), policy)).toBe("rollback");
  });

  it("Non-safe-integer version fails closed: a fractional cached version with other bytes", () => {
    const policy = { nowMs: freshClock, floor: 1, cached: candidate(6.5, [1, 2, 3]) };
    expect(freshnessProblem(candidate(7, [4, 5, 6]), policy)).toBe("rollback");
  });

  it("Non-finite floor fails closed", () => {
    for (const floor of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const policy = { nowMs: freshClock, floor, cached: null };
      expect(freshnessProblem(candidate(5), policy)).toBe("rollback");
    }
  });
});

describe("filterByTools", () => {
  const fee = makeType("xrpl.fee", "xrpl_fee");
  const vault = makeType("xrpl.vault", "xrpl_vault_info");

  it("Unknown tool skipped", () => {
    const catalog = makeCatalog(5, { types: [fee, vault] });
    const result = filterByTools(catalog, new Set(["xrpl_fee"]));
    expect(result.catalog.types).toEqual([fee]);
    expect(result.skipped).toEqual(["xrpl.vault"]);
  });

  it("Unknown tool skipped: keeps order, other members, and does not mutate the input", () => {
    const tail = makeType("xrpl.tail", "xrpl_tail");
    const topic = { id: "fees", title: { en: "Fees", es: "Tarifas" } };
    const catalog = deepFreeze(makeCatalog(5, { topics: [topic], types: [vault, fee, tail] }));
    const result = filterByTools(catalog, new Set(["xrpl_fee", "xrpl_tail"]));
    expect(result.catalog.types.map((type) => type.id)).toEqual(["xrpl.fee", "xrpl.tail"]);
    expect(result.catalog.version).toBe(5);
    expect(result.catalog.issued_at).toBe(catalog.issued_at);
    expect(result.catalog.expires_at).toBe(catalog.expires_at);
    expect(catalog.types).toEqual([vault, fee, tail]);
  });

  it("Tool names match exactly", () => {
    const catalog = makeCatalog(5, { types: [fee] });
    const result = filterByTools(catalog, new Set(["XRPL_FEE", "xrpl_fee "]));
    expect(result.catalog.types).toEqual([]);
    expect(result.skipped).toEqual(["xrpl.fee"]);
  });

  it("Empty known tools", () => {
    const topic = { id: "fees", title: { en: "Fees", es: "Tarifas" } };
    const catalog = makeCatalog(5, { topics: [topic], types: [fee, vault] });
    const result = filterByTools(catalog, new Set());
    expect(result.catalog.types).toEqual([]);
    expect(result.catalog.topics).toEqual([topic]);
    expect(result.skipped).toEqual(["xrpl.fee", "xrpl.vault"]);
  });

  it("Topics kept when their types are dropped", () => {
    const topic = { id: "vaults", title: { en: "Vaults", es: "Bovedas" } };
    const catalog = makeCatalog(5, { topics: [topic], types: [vault] });
    const result = filterByTools(catalog, new Set(["xrpl_fee"]));
    expect(result.catalog.topics).toEqual([topic]);
  });

  it("Every tool known: nothing is dropped", () => {
    const catalog = makeCatalog(5, { types: [fee, vault] });
    const result = filterByTools(catalog, new Set(["xrpl_fee", "xrpl_vault_info"]));
    expect(result.catalog.types).toEqual([fee, vault]);
    expect(result.skipped).toEqual([]);
  });
});
