import React from "react";
import type { Metadata } from "next";
import { MessagesSquare } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { ChatInbox } from "@/components/chat/ChatInbox";
import { hasRole, requireUser } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tin nhắn website" };

/** Website chat (Wix Chat on www.avs-tek.vn): read, reply, and who gets e-mailed. */
export default async function ChatPage(props: PageProps<"/admin/chat">) {
  const user = await requireUser("viewer");
  const c = (await props.searchParams).c;
  return (
    <DashboardLayout>
      <PageHeader
        title="Tin nhắn website"
        description="Tin nhắn khách gửi qua khung chat trên www.avs-tek.vn. Trả lời tại đây, khách thấy ngay trong khung chat."
        icon={<MessagesSquare className="size-5" />}
      />
      <ChatInbox
        initialConversationId={typeof c === "string" ? c : null}
        canReply={hasRole(user, "editor")}
        isAdmin={hasRole(user, "admin")}
      />
    </DashboardLayout>
  );
}
