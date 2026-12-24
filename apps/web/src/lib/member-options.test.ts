import { describe, expect, test } from "bun:test";
import { type Candidate, localImage, memberChoices } from "./member-options.ts";

const ada: Candidate = {
  id: "u1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  image: null,
  invited: false,
};
const mail = { mailEnabled: true, invitedEmails: [] };

describe("member picker options", () => {
  test("people found are offered in order", () => {
    const { options, note } = memberChoices("ada", [ada], mail);
    expect(options.map((o) => o.email)).toEqual(["ada@example.com"]);
    expect(note).toBeNull();
  });

  test("a typed email that matches no one is offered as an invite, last", () => {
    const { options } = memberChoices(" New@Example.com ", [ada], mail);
    expect(options.at(-1)).toEqual({
      kind: "invite",
      id: "invite",
      email: "new@example.com",
      resend: false,
    });
  });

  test("an email someone has already signed up with is not offered as an invite", () => {
    const { options } = memberChoices("ADA@example.com", [ada], mail);
    expect(options.map((o) => o.kind)).toEqual(["person"]);
  });

  test("an email with a pending invite offers to send it again", () => {
    const { options } = memberChoices("new@example.com", [], {
      mailEnabled: true,
      invitedEmails: ["new@example.com"],
    });
    expect(options).toEqual([{
      kind: "invite",
      id: "invite",
      email: "new@example.com",
      resend: true,
    }]);
  });

  test("without SMTP a typed email gets a note saying why it cannot be invited", () => {
    const { options, note } = memberChoices("new@example.com", [], {
      mailEnabled: false,
      invitedEmails: [],
    });
    expect(options).toEqual([]);
    expect(note).toContain("needs SMTP");
  });

  test("partial text is never offered as an invite", () => {
    expect(memberChoices("new@", [], mail).options).toEqual([]);
  });

  test("only pictures served by Tail itself are shown", () => {
    expect(localImage("/avatars/1.png")).toBe("/avatars/1.png");
    expect(localImage("https://images.example.com/a.png")).toBeUndefined();
    expect(localImage("//images.example.com/a.png")).toBeUndefined();
    expect(localImage(null)).toBeUndefined();
  });
});
