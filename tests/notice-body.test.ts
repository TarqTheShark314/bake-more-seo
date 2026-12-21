import { describe, expect, it } from "vitest";
import { MAX_NOTICE_BODY, noticeBody } from "@/lib/audits/stored-text";

describe("notice bodies", () => {
  it("keeps normal sentences and shrinks a stored failed insert", async () => {
    expect(noticeBody("Site health is 70 after falling from 80.")).toBe("Site health is 70 after falling from 80.");
    const huge = `Failed query: insert into "audit_page_captures" ("id", "body") values ($1, $2) params: 1,${"<div>product</div>".repeat(200_000)}`;
    const short = noticeBody(huge);
    expect(short.length).toBeLessThanOrEqual(MAX_NOTICE_BODY);
    expect(short).not.toContain("<div>product</div><div>");
  });
});
