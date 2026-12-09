import { NextRequest } from "next/server";
import {
  handleDocumentDelete,
  handleDocumentGet,
  handleDocumentPost,
  handleDocumentPut,
} from "@/lib/erpnext/document-handler";

export async function GET(request: NextRequest) {
  return handleDocumentGet(request);
}

export async function POST(request: NextRequest) {
  return handleDocumentPost(request);
}

export async function PUT(request: NextRequest) {
  return handleDocumentPut(request);
}

export async function PATCH(request: NextRequest) {
  return handleDocumentPut(request);
}

export async function DELETE(request: NextRequest) {
  return handleDocumentDelete(request);
}
