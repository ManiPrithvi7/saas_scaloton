export type ErpMutationAction = "create" | "update" | "delete" | "submit" | "cancel";

export function logErpMutation(params: {
  userId: string;
  doctype: string;
  name?: string;
  action: ErpMutationAction;
}): void {
  console.log(
    JSON.stringify({
      type: "erp_mutation",
      userId: params.userId,
      doctype: params.doctype,
      name: params.name ?? null,
      action: params.action,
      ts: Date.now(),
    })
  );
}
