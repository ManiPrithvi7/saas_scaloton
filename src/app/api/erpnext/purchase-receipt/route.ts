import { NextRequest } from "next/server";
import { handleList, handleCreate, handleUpdate, handleDelete } from "@/lib/erpnext/api-handler";

const DOCTYPE = "Purchase Receipt";
const DEFAULT_FIELDS = ["name", "supplier", "posting_date", "grand_total", "status", "docstatus"];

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
