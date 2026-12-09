-- DropIndex
DROP INDEX "CapabilityRun_docname_stageKey_capabilityKey_key";

-- CreateIndex
CREATE UNIQUE INDEX "CapabilityRun_workflowId_docname_stageKey_capabilityKey_key" ON "CapabilityRun"("workflowId", "docname", "stageKey", "capabilityKey");
