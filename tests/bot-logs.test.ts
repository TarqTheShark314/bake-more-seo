import { describe, expect, it } from "vitest";
import { parseBotLog, parseBotLogVerified } from "@/lib/logs/parse";

const google = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const gpt = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot";

describe("bot log parsers", () => {
  it("leaves an empty or unreadable log unknown", () => {
    expect(parseBotLog("  ").googlebot).toBeNull();
    expect(parseBotLog("this is not a log").state).toBe("unknown");
    expect(parseBotLog("this is not a log").googlebot).toBeNull();
  });

  it("parses Combined, Kinsta, W3C, and AWS Classic Load Balancer lines", () => {
    const combined = parseBotLog(`1.1.1.1 - - [10/Oct/2024:13:55:36 +0000] "GET /notes.html HTTP/1.1" 200 100 "-" "${google}"`);
    expect(combined).toMatchObject({ state: "known", format: "combined", googlebot: 0 });
    expect(combined.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);
    expect(combined.pages[0]).toEqual({ key: "/notes.html", hits: 1 });
    expect(combined.fileTypes[0]).toEqual({ key: "html", hits: 1 });
    expect(combined.statuses[0]).toEqual({ key: "200", hits: 1 });

    const kinsta = parseBotLog(`1.1.1.1 - - [10/Oct/2024:13:55:36 +0000] "GET /ai HTTP/1.1" 204 20 "-" "${gpt}" "9.9.9.9"`);
    expect(kinsta.format).toBe("kinsta");
    expect(kinsta.aiBots).toEqual([]);
    expect(kinsta.unverified).toEqual([{ name: "GPTBot", hits: 1 }]);
    expect(kinsta.googlebot).toBe(0);

    const w3c = parseBotLog(["#Fields: date time cs-method cs-uri-stem sc-status cs(User-Agent)", `2024-10-10 13:55:36 GET /notes.html 200 ${google.replaceAll(" ", "+")}`].join("\n"));
    expect(w3c).toMatchObject({ state: "known", format: "w3c", googlebot: 0 });
    expect(w3c.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);

    const elb = parseBotLog(`2024-10-10T13:55:36.123456Z 1.1.1.1:1234 10.0.0.2:80 0.001 0.002 0.000 200 200 0 100 "GET https://riverbend.example:443/notes.html HTTP/1.1" "${google}" ECDHE TLS`);
    expect(elb).toMatchObject({ state: "known", format: "elb", googlebot: 0 });
    expect(elb.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);
    expect(elb.pages[0]?.key).toBe("/notes.html");
  });

  it("keeps a broken line out of the hit counts", () => {
    const report = parseBotLog(`1.1.1.1 - - [10/Oct/2024:13:55:36 +0000] "GET /notes.html HTTP/1.1" 200 100 "-" "${google}"\nnot a log line`);
    expect(report.state).toBe("partial");
    expect(report.unparsed).toBe(1);
    expect(report.googlebot).toBe(0);
    expect(report.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);
  });

  it("counts a Googlebot hit only when the IP is in the published range", () => {
    const verified = parseBotLog(`66.249.66.1 - - [10/Oct/2024:13:55:36 +0000] "GET /notes.html HTTP/1.1" 200 100 "-" "${google}"`);
    const spoofed = parseBotLog(`1.2.3.4 - - [10/Oct/2024:13:55:36 +0000] "GET /notes.html HTTP/1.1" 200 100 "-" "${google}"`);
    expect(verified.googlebot).toBe(1);
    expect(verified.unverified).toEqual([]);
    expect(spoofed.googlebot).toBe(0);
    expect(spoofed.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);
  });

  it("confirms a Googlebot hit by reverse DNS when the published range does not list the IP", async () => {
    const line = `203.0.113.8 - - [10/Oct/2024:13:55:36 +0000] "GET /notes.html HTTP/1.1" 200 100 "-" "${google}"`;
    const report = await parseBotLogVerified(line, {
      reverse: async () => ["crawl-203-0-113-8.googlebot.com"],
      forward: async () => ["203.0.113.8"],
    });
    expect(report.googlebot).toBe(1);
    expect(report.unverified).toEqual([]);
    const mismatch = await parseBotLogVerified(line, {
      reverse: async () => ["crawl-203-0-113-8.googlebot.com"],
      forward: async () => ["203.0.113.9"],
    });
    expect(mismatch.googlebot).toBe(0);
    expect(mismatch.unverified).toEqual([{ name: "Googlebot", hits: 1 }]);
  });
});
