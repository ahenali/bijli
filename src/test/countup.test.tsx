import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CountUp } from "@/components/bijli/ui";

describe("CountUp", () => {
  it("tweens to the value and stops", async () => {
    const { container, rerender } = render(<CountUp value={0} />);
    rerender(<CountUp value={38346} />);
    await waitFor(
      () => expect(container.textContent).toBe("Rs 38,346"),
      { timeout: 2000 },
    );
    // It settles: no further renders change the text.
    expect(container.textContent).toBe("Rs 38,346");
  });

  it("starts from the last shown value, not zero", async () => {
    const { container, rerender } = render(<CountUp value={1000} />);
    rerender(<CountUp value={2000} />);
    await waitFor(() => expect(container.textContent).toBe("Rs 2,000"), { timeout: 2000 });
    rerender(<CountUp value={3000} />);
    await waitFor(() => expect(container.textContent).toBe("Rs 3,000"), { timeout: 2000 });
  });
});
