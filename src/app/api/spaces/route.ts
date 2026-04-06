import { NextResponse } from "next/server";
import {
  getSpacesAndBuildings,
  getFloors,
  getNeighborhoods,
  getSpaceTypes,
  getFunctions,
} from "@/lib/density";
import { cacheGet, cacheSet } from "@/lib/cache";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const buildingsParam = searchParams.get("buildings") ?? "";
    const cacheKey = `spaces:${buildingsParam}`;

    // Check cache first
    const cached = cacheGet<object>(cacheKey);
    if (cached) {
      console.log(`Cache hit: ${cacheKey}`);
      return NextResponse.json(cached);
    }

    const { spaces: allSpaces, buildings } = await getSpacesAndBuildings();

    // Filter by buildings if provided (comma-separated)
    let spaces = allSpaces;
    if (buildingsParam) {
      const selectedBuildings = buildingsParam.split(",").map((b) => b.trim().toLowerCase());
      spaces = allSpaces.filter(
        (s) =>
          s.buildingName !== null &&
          selectedBuildings.includes(s.buildingName.toLowerCase())
      );
    }

    // Derive floors/neighborhoods/spaceTypes/functions from (building-filtered) spaces so they cascade
    const floors = getFloors(spaces);
    const neighborhoods = getNeighborhoods(spaces);
    const spaceTypes = getSpaceTypes(spaces);
    const functions = getFunctions(spaces);

    const result = { spaces, buildings, floors, neighborhoods, spaceTypes, functions };
    cacheSet(cacheKey, result);

    return NextResponse.json(result);
  } catch (error) {
    console.error("Error fetching spaces:", error);
    return NextResponse.json(
      { error: "Failed to fetch spaces" },
      { status: 500 }
    );
  }
}
