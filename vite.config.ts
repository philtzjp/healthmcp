import { philtz } from "@startingpoint/config";
import { defineConfig } from "vite-plus";

export default defineConfig(
  philtz({
    run: {
      tasks: {
        verify: { command: [], dependsOn: ["check", "fallow", "test"] },
      },
    },
  }),
);
