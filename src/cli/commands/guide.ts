import { guideIndex, guideTopics, readGuide } from "../../guide/guide.ts";
import { defineCommand, UsageError } from "../command.ts";

export const guide = defineCommand({
  name: "guide",
  usage: "reel guide [topic]",
  summary:
    "Print a Markdown brief: for a reviewer, the finding catalog, or how to get an asset. With no topic, list the topics and when to read each. No --json.",
  options: {},
  maxPositionals: 1,
  noJson: true,
  async run({ positionals }) {
    const topic = positionals[0];
    if (topic === undefined) {
      return { json: undefined, text: guideIndex(await guideTopics()), findings: [] };
    }
    const text = await readGuide(topic);
    if (text === undefined) {
      const topics = (await guideTopics()).map((guide) => guide.name).join(", ");
      throw new UsageError(`unknown guide topic "${topic}"; topics: ${topics}`);
    }
    return { json: undefined, text, findings: [] };
  },
});
