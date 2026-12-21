import { DEFAULT_SCHEDULE_BATCH, MAX_SCHEDULE_BATCH } from "@/lib/schedule/profile";
import { isUuid } from "@/server/runtime";

export type ScheduleBody = {
  projectId?: string;
  projectIds?: string[];
  offset: number;
  limit: number;
  force: boolean;
  /** Read the latest audit run and do not crawl. */
  probe: boolean;
};

export function parseScheduleBody(body: unknown): { ok: true; value: ScheduleBody } | { ok: false; message: string } {
  if (body === null || body === undefined) {
    return { ok: true, value: { offset: 0, limit: DEFAULT_SCHEDULE_BATCH, force: false, probe: false } };
  }
  if (typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "Body must be a JSON object." };
  }
  const record = body as Record<string, unknown>;
  if (record.projectId !== undefined && record.projectIds !== undefined) {
    return { ok: false, message: "Send projectId or projectIds, not both." };
  }

  let projectId: string | undefined;
  if (record.projectId !== undefined) {
    if (typeof record.projectId !== "string" || !isUuid(record.projectId)) {
      return { ok: false, message: "projectId must be a project UUID." };
    }
    projectId = record.projectId;
  }

  let projectIds: string[] | undefined;
  if (record.projectIds !== undefined) {
    if (!Array.isArray(record.projectIds) || record.projectIds.length === 0) {
      return { ok: false, message: "projectIds must be a non-empty array of project UUIDs." };
    }
    if (record.projectIds.length > MAX_SCHEDULE_BATCH) {
      return {
        ok: false,
        message: `Send at most ${MAX_SCHEDULE_BATCH} project ids per call. Page with offset and limit so one cron tick cannot refresh the whole portfolio.`,
      };
    }
    if (!record.projectIds.every((id) => typeof id === "string" && isUuid(id))) {
      return { ok: false, message: "projectIds must be a non-empty array of project UUIDs." };
    }
    projectIds = record.projectIds;
  }

  let offset = 0;
  if (record.offset !== undefined) {
    if (typeof record.offset !== "number" || !Number.isInteger(record.offset) || record.offset < 0) {
      return { ok: false, message: "offset must be a whole number starting at 0." };
    }
    offset = record.offset;
  }

  let limit = DEFAULT_SCHEDULE_BATCH;
  if (record.limit !== undefined) {
    if (typeof record.limit !== "number" || !Number.isInteger(record.limit) || record.limit < 1 || record.limit > MAX_SCHEDULE_BATCH) {
      return { ok: false, message: `limit must be a whole number from 1 to ${MAX_SCHEDULE_BATCH}.` };
    }
    limit = record.limit;
  }

  if (record.force !== undefined && typeof record.force !== "boolean") {
    return { ok: false, message: "force must be true or false. Omit it to stay cache-first." };
  }
  if (record.probe !== undefined && typeof record.probe !== "boolean") {
    return { ok: false, message: "probe must be true or false." };
  }

  return { ok: true, value: { projectId, projectIds, offset, limit, force: record.force === true, probe: record.probe === true } };
}

export type ScheduleSelection<T extends { id: string }> = {
  selected: T[];
  offset: number;
  limit: number;
  total: number;
  nextOffset: number | null;
  done: boolean;
};

export function selectScheduleProjects<T extends { id: string }>(
  projects: T[],
  body: ScheduleBody,
): { ok: true; value: ScheduleSelection<T> } | { ok: false; status: 404; message: string } {
  const ordered = [...projects].sort((a, b) => a.id.localeCompare(b.id));

  if (body.projectId) {
    const project = ordered.find((item) => item.id === body.projectId);
    if (!project) return { ok: false, status: 404, message: "Project not found." };
    return { ok: true, value: { selected: [project], offset: 0, limit: 1, total: 1, nextOffset: null, done: true } };
  }

  if (body.projectIds) {
    const byId = new Map(ordered.map((project) => [project.id, project]));
    const selected: T[] = [];
    for (const id of body.projectIds) {
      const project = byId.get(id);
      if (!project) return { ok: false, status: 404, message: "Project not found." };
      selected.push(project);
    }
    return {
      ok: true,
      value: { selected, offset: 0, limit: selected.length, total: selected.length, nextOffset: null, done: true },
    };
  }

  const selected = ordered.slice(body.offset, body.offset + body.limit);
  const next = body.offset + selected.length;
  const done = next >= ordered.length;
  return {
    ok: true,
    value: {
      selected,
      offset: body.offset,
      limit: body.limit,
      total: ordered.length,
      nextOffset: done ? null : next,
      done,
    },
  };
}
