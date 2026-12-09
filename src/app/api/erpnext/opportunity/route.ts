import { NextRequest } from "next/server";
import { handleList, handleCreate, handleUpdate, handleDelete } from "@/lib/erpnext/api-handler";

const DOCTYPE = "Opportunity";
const DEFAULT_FIELDS = ["name", "opportunity_from", "party_name", "opportunity_amount", "status", "modified"];

export async function GET(request: NextRequest) {
  return handleList(DOCTYPE, request, DEFAULT_FIELDS);
}

export async function POST(request: NextRequest) {
  return handleCreate(DOCTYPE, request);
}

export async function PATCH(request: NextRequest) {
  return handleUpdate(DOCTYPE, request);
}

export async function DELETE(request: NextRequest) {
  return handleDelete(DOCTYPE, request);
}
