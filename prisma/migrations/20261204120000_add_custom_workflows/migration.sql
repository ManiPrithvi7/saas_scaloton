-- CreateTable
CREATE TABLE "Workflow" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "driverDoctype" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStage" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "docStatus" INTEGER NOT NULL DEFAULT 0,
    "allowEdit" TEXT,
    "gate" TEXT NOT NULL DEFAULT 'soft',
    "fieldConfig" JSONB,
    "erpStateName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowAction" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fromStageKey" TEXT NOT NULL,
    "toStageKey" TEXT NOT NULL,
    "allowedRole" TEXT,
    "condition" TEXT,
    "capabilityKey" TEXT,
    "gate" TEXT NOT NULL DEFAULT 'hard',

    CONSTRAINT "WorkflowAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CapabilityRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "doctype" TEXT NOT NULL,
    "docname" TEXT NOT NULL,
    "stageKey" TEXT NOT NULL,
    "capabilityKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapabilityRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Workflow_orgId_slug_key" ON "Workflow"("orgId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStage_workflowId_key_key" ON "WorkflowStage"("workflowId", "key");

-- CreateIndex
CREATE INDEX "WorkflowAction_workflowId_fromStageKey_idx" ON "WorkflowAction"("workflowId", "fromStageKey");

-- CreateIndex
CREATE INDEX "CapabilityRun_orgId_idx" ON "CapabilityRun"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "CapabilityRun_docname_stageKey_capabilityKey_key" ON "CapabilityRun"("docname", "stageKey", "capabilityKey");

-- AddForeignKey
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStage" ADD CONSTRAINT "WorkflowStage_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAction" ADD CONSTRAINT "WorkflowAction_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAction" ADD CONSTRAINT "WorkflowAction_workflowId_fromStageKey_fkey" FOREIGN KEY ("workflowId", "fromStageKey") REFERENCES "WorkflowStage"("workflowId", "key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowAction" ADD CONSTRAINT "WorkflowAction_workflowId_toStageKey_fkey" FOREIGN KEY ("workflowId", "toStageKey") REFERENCES "WorkflowStage"("workflowId", "key") ON DELETE CASCADE ON UPDATE CASCADE;

