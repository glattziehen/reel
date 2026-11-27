import { guideTopics, readGuide } from "../../guide/guide.ts";
import { defineCommand, UsageError } from "../command.ts";

export const guide = defineCommand({
  name: "guide",
  usage: "reel guide <topic>",
  summary:
    "Print a Markdown brief to hand to an agent of your own (topics: findings, review). No --json.",
  options: {},
  maxPositionals: 1,
  noJson: true,
  async run({ positionals }) {
    const topic = positionals[0];
    const text = topic === undefined ? undefined : await readGuide(topic);
    if (text === undefined) {
      const topics = (await guideTopics()).join(", ");
      throw new UsageError(
        topic === undefined
          ? `reel guide needs a topic: ${topics}`
          : `unknown guide topic "${topic}"; topics: ${topics}`,
      );
    }
    return { json: undefined, text, findings: [] };
  },
});
