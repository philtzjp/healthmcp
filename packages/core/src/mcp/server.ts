import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { OuraClient } from "../oura/client.ts";

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
  .optional();

const dateRangeShape = {
  start_date: isoDateSchema.describe("Start date in YYYY-MM-DD format (inclusive)"),
  end_date: isoDateSchema.describe("End date in YYYY-MM-DD format (inclusive)"),
};

const datetimeRangeShape = {
  start_datetime: z
    .string()
    .optional()
    .describe("Start timestamp in ISO 8601 format, e.g. 2026-12-01T00:00:00Z"),
  end_datetime: z
    .string()
    .optional()
    .describe("End timestamp in ISO 8601 format, e.g. 2026-12-02T00:00:00Z"),
};

function formatToolResult(payload: unknown): { content: { type: "text"; text: string }[] } {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function defaultDateRange(
  startDate?: string,
  endDate?: string,
): {
  startDate: string;
  endDate: string;
} {
  const today = new Date();
  const resolvedEnd = endDate ?? today.toISOString().slice(0, 10);
  if (startDate) {
    return { startDate, endDate: resolvedEnd };
  }
  const sevenDaysAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { startDate: sevenDaysAgo.toISOString().slice(0, 10), endDate: resolvedEnd };
}

function registerSummaryAndPersonalTools(server: McpServer, client: OuraClient): void {
  server.registerTool(
    "get_health_summary",
    {
      title: "Get Oura Health Summary",
      description:
        "Fetch a combined summary of daily sleep, readiness, activity, stress, and resilience for a date range (defaults to the last 7 days).",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) => {
      const range = defaultDateRange(start_date, end_date);
      const [sleep, readiness, activity, stress, resilience] = await Promise.all([
        client.getDailySleep(range),
        client.getDailyReadiness(range),
        client.getDailyActivity(range),
        client.getDailyStress(range),
        client.getDailyResilience(range),
      ]);
      return formatToolResult({
        range,
        daily_sleep: sleep,
        daily_readiness: readiness,
        daily_activity: activity,
        daily_stress: stress,
        daily_resilience: resilience,
      });
    },
  );

  server.registerTool(
    "get_personal_info",
    {
      title: "Get Personal Info",
      description:
        "Fetch the Oura user's personal info (age, weight, height, biological sex, email).",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => formatToolResult(await client.getPersonalInfo()),
  );
}

function registerSleepAndReadinessTools(server: McpServer, client: OuraClient): void {
  server.registerTool(
    "get_daily_sleep",
    {
      title: "Get Daily Sleep",
      description: "Fetch daily sleep scores and contributors from Oura Ring.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getDailySleep({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_sleep_details",
    {
      title: "Get Sleep Details",
      description:
        "Fetch detailed sleep sessions including sleep stages, bedtime, HRV, average heart rate, and breathing rate.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getSleepDetails({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_daily_readiness",
    {
      title: "Get Daily Readiness",
      description:
        "Fetch daily readiness scores, temperature deviation, and recovery contributors.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(
        await client.getDailyReadiness({ startDate: start_date, endDate: end_date }),
      ),
  );
}

function registerActivityAndVitalsTools(server: McpServer, client: OuraClient): void {
  server.registerTool(
    "get_daily_activity",
    {
      title: "Get Daily Activity",
      description: "Fetch daily activity scores, steps, calories, and movement metrics.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getDailyActivity({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_daily_stress",
    {
      title: "Get Daily Stress",
      description: "Fetch daily daytime stress and recovery minutes from Oura Ring.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getDailyStress({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_daily_resilience",
    {
      title: "Get Daily Resilience",
      description: "Fetch daily resilience levels and contributors.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(
        await client.getDailyResilience({ startDate: start_date, endDate: end_date }),
      ),
  );

  server.registerTool(
    "get_daily_spo2",
    {
      title: "Get Daily SpO2",
      description: "Fetch daily blood oxygen saturation (SpO2) averages.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getDailySpo2({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_heart_rate",
    {
      title: "Get Heart Rate",
      description: "Fetch time-series heart rate measurements within an ISO 8601 datetime range.",
      inputSchema: datetimeRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_datetime, end_datetime }) =>
      formatToolResult(
        await client.getHeartRate({ startDatetime: start_datetime, endDatetime: end_datetime }),
      ),
  );
}

function registerEventTools(server: McpServer, client: OuraClient): void {
  server.registerTool(
    "get_workouts",
    {
      title: "Get Workouts",
      description:
        "Fetch recorded workout sessions including activity type, calories, and distance.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getWorkouts({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_sessions",
    {
      title: "Get Guided Sessions",
      description: "Fetch meditation, breathing, and rest sessions recorded with Oura.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getSessions({ startDate: start_date, endDate: end_date })),
  );

  server.registerTool(
    "get_tags",
    {
      title: "Get Enhanced Tags",
      description: "Fetch user-added tags and annotations from Oura.",
      inputSchema: dateRangeShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ start_date, end_date }) =>
      formatToolResult(await client.getTags({ startDate: start_date, endDate: end_date })),
  );
}

export function createOuraMcpServer(client: OuraClient): McpServer {
  const server = new McpServer({
    name: "healthmcp-oura",
    version: "0.1.0",
  });
  registerSummaryAndPersonalTools(server, client);
  registerSleepAndReadinessTools(server, client);
  registerActivityAndVitalsTools(server, client);
  registerEventTools(server, client);
  return server;
}
