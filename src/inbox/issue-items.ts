import type { IssueSummary, Issues } from "../github/issues.ts";
import { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { Status } from "../status/status.ts";
import type { Team } from "../team/team.ts";
import type { InboxItem, InboxSource, Section } from "./inbox.ts";
import { LabelProblems } from "./label-problems.ts";
import { questionItem } from "./question-item.ts";
import type { Questions } from "./questions.ts";

/** The issues that wait on the owner. One issue can give several items, such as a question and wrong labels. */
export class IssueItems implements InboxSource {
  private readonly issues: Pick<Issues, "listOpen">;
  private readonly questions: Questions;
  private readonly team: Team;
  private readonly vocabulary: StatusVocabulary;
  private readonly labelProblems: LabelProblems;

  constructor(issues: Pick<Issues, "listOpen">, questions: Questions, team: Team) {
    this.issues = issues;
    this.questions = questions;
    this.team = team;
    this.vocabulary = new StatusVocabulary(team);
    this.labelProblems = new LabelProblems(team);
  }

  async items(): Promise<readonly InboxItem[]> {
    const issues = await this.issues.listOpen();
    return (await Promise.all(issues.map((issue) => this.itemsOf(issue)))).flat();
  }

  private async itemsOf(issue: IssueSummary): Promise<readonly InboxItem[]> {
    const { number, labels } = issue;
    const statuses = this.vocabulary.find(labels);
    const items: InboxItem[] = [];
    if (statuses.some(isAsking)) items.push(questionItem("question", issue, await this.questions.lastOn(number)));
    if (statuses.some((status) => this.isLocalWork(status)))
      items.push(itemFor("platform", `Do the platform work on #${number}`, issue));
    const problems = this.labelProblems.of(issue);
    if (problems.length > 0)
      items.push(itemFor("labels", `Fix the labels on #${number} (${problems.join("; ")})`, issue));
    if (statuses.some(isOnHold)) items.push(itemFor("on hold", `#${number} is on hold`, issue));
    return items;
  }

  /** Work for a role that runs on the owner's machine, so only the owner can start it. */
  private isLocalWork(status: Status): boolean {
    if (status.kind !== "role" || status.state !== "to do") return false;
    return this.team.stageRoles.some((role) => role.local && role.handle === status.handle);
  }
}

const isAsking = (status: Status): boolean => status.kind === "role" && status.state === "asking owner";
const isOnHold = (status: Status): boolean => status.kind === "fixed" && status.name === "on hold";

const itemFor = (section: Section, todo: string, { title, url }: IssueSummary): InboxItem => ({
  section,
  todo,
  title,
  url,
});
