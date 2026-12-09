import { NextRequest } from "next/server";
import { handleList, handleCreate, handleUpdate, handleDelete } from "@/lib/erpnext/api-handler";

const DOCTYPE = "Material Request";
const DEFAULT_FIELDS = [
  "name",
  "title",
  "material_request_type",
  "company",
  "status",
  "transaction_date",
  "schedule_date",
  "modified",
];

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

