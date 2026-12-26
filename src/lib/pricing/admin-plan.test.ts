/**
 * 牌价·套餐面策展单测(M55 批A,prisma mock 无真库):套餐列表过滤与排序传参。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const planFindMany = vi.fn();
const planCount = vi.fn();
const planDeleteMany = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/db", () => ({
  prisma: {
    codingPlan: {
      findMany: (...a: unknown[]) => planFindMany(...a),
      count: (...a: unknown[]) => planCount(...a),
      deleteMany: (...a: unknown[]) => planDeleteMany(...a),
    },
  },
}));

import { bulkDeleteCodingPlans, listCodingPlans } from "./admin-plan";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("套餐列表过滤", () => {
  it("status 过滤下推 where,排序 sortOrder→updatedAt", async () => {
    planFindMany.mockResolvedValue([]);
    await listCodingPlans({ status: "pending" });
    expect(planFindMany).toHaveBeenCalledWith({
      where: { status: "pending" },
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
    });
    await listCodingPlans();
    expect(planFindMany).toHaveBeenLastCalledWith({
      where: {},
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
    });
  });
});

describe("套餐批量删除", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    planCount.mockResolvedValue(0);
    planDeleteMany.mockResolvedValue({ count: 0 });
  });

  it("人工定稿行跳过(不删),其余删除;回报删/跳计数", async () => {
    planCount.mockResolvedValue(1);
    planDeleteMany.mockResolvedValue({ count: 2 });
    const r = await bulkDeleteCodingPlans(["1", "2", "3"]);
    expect(r).toEqual({ deleted: 2, skippedPinned: 1 });
    expect(planDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(1), BigInt(2), BigInt(3)] }, isPinned: false },
    });
    expect(planCount).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(1), BigInt(2), BigInt(3)] }, isPinned: true },
    });
  });

  it("非法 id 剔除;全非法则不触库", async () => {
    const r = await bulkDeleteCodingPlans(["x", "y"]);
    expect(r).toEqual({ deleted: 0, skippedPinned: 0 });
    expect(planDeleteMany).not.toHaveBeenCalled();
  });
});
