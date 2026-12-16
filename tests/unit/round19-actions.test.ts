import { describe, expect, it } from "vitest";
import { formatBaseUnitReturnQuantity } from "@/lib/sales-return-display";
import { withSafeRevalidation } from "@/lib/action-result";

describe("Round 19 action and return invariants", () => {
  it("shows entered quantity and converted base quantity together", () => {
    expect(formatBaseUnitReturnQuantity(0.05, 20, "طن", "شيكارة")).toBe("0.050 طن (1.000 شيكارة)");
  });

  it("reports a write as applied even if revalidation throws", async () => {
    const result = await withSafeRevalidation(
      { success: true, movementId: "movement-1", baseQuantity: 1, balanceAfter: 6 },
      () => {
        throw new Error("Server Components render failed");
      }
    );

    expect(result.success).toBe(true);
    expect(result.message).toContain("تم تطبيق التغيير");
  });
});
