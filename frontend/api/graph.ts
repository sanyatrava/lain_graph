import type { GraphResponse } from "../types/graph";

const API_URL = "/api";

export async function fetchDNSGraph(
  domain: string
): Promise<GraphResponse> {
  const params = new URLSearchParams({ domain });

  const response = await fetch(
    `${API_URL}/api/dns-graph?${params.toString()}`
  );

  if (!response.ok) {
    throw new Error(`Ошибка сервера: ${response.status}`);
  }

  const data: GraphResponse = await response.json();

  if (data.error) {
    throw new Error(data.error);
  }

  return data;
}