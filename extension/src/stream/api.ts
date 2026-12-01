import { api, json, registerWorker } from "../api";
import { instructionsSchema, type Report } from "./contracts";
export const streamApi = {
  register: registerWorker,
  claim: async (worker: string) =>
    instructionsSchema.parse(
      await api(`/workers/${worker}/claim`, json("POST", {}), "stream"),
    ),
  poll: async (worker: string, job: string, generation: number) =>
    instructionsSchema.parse(
      await api(
        `/workers/${worker}/jobs/${job}/instructions?assignment_generation=${generation}`,
        {},
        "stream",
      ),
    ),
  report: async (worker: string, job: string, report: Report) =>
    instructionsSchema.parse(
      await api(
        `/workers/${worker}/jobs/${job}/reports`,
        json("POST", report),
        "stream",
      ),
    ),
};
export type StreamApi = typeof streamApi;
