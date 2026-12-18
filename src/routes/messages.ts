import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../errors.js";
import { SendError, type Sender } from "../mail/smtp.js";
import { pageSize, type Changes, type Content, type Message, type MessageStore, type View } from "../mail/store.js";

interface Compose {
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  draft: boolean;
}

export const messageRoutes = (store: MessageStore, owner: string, sender: Sender | undefined): Router => {
  const router = Router();

  const toContent = ({ to, cc = [], subject, body }: Compose): Content => ({
    from: owner,
    to: to.map((value) => value.trim()).filter(Boolean),
    cc: cc.map((value) => value.trim()).filter(Boolean),
    subject: subject.replace(/[\r\n]+/g, " "),
    body,
  });

  const checkRecipients = ({ to, cc }: Content): void => {
    if (!to.length) throw new HttpError(400, "Add at least one recipient");
    if ([...to, ...cc].some((address) => !z.email().safeParse(address).success)) {
      throw new HttpError(400, "Invalid recipient address");
    }
  };

  const deliver = async (content: Content): Promise<void> => {
    const onlyOwner = [...content.to, ...content.cc].every((address) => address.toLowerCase() === owner);
    if (sender) {
      try {
        await sender(content);
      } catch (error) {
        console.error("SMTP error:", error instanceof Error ? error.message : error);
        const reason = error instanceof SendError ? `: ${error.message}` : "";
        throw new HttpError(502, `The mail server refused the message${reason}`);
      }
    } else if (onlyOwner) {
      await store.insert(content, "inbox", { isRead: false });
    } else {
      throw new HttpError(503, "Sending is not configured, save it as a draft instead");
    }
  };

  const load = async (id: string): Promise<Message> => {
    const message = await store.find(id);
    if (!message) throw new HttpError(404, "Message not found");
    return message;
  };

  router.get("/", async (request, response) => {
    const { folder = "inbox", label, q, page = 1 } = request.query as {
      folder?: View;
      label?: string;
      q?: string;
      page?: number;
    };
    const result = await store.list({ view: folder, label, search: q?.trim(), page: Number(page) });
    response.json({ ...result, page: Number(page), pageSize });
  });

  router.get("/counts", async (_request, response) => {
    response.json(await store.counts());
  });

  router.post("/", async (request, response) => {
    const compose = request.body as Compose;
    const content = toContent(compose);
    if (!compose.draft) {
      checkRecipients(content);
      await deliver(content);
    }
    const id = await store.insert(content, compose.draft ? "drafts" : "sent");
    response.status(201).json(await load(id as string));
  });

  router.get("/:id", async (request, response) => {
    response.json(await load(request.params.id));
  });

  router.put("/:id", async (request, response) => {
    const { id } = request.params;
    const compose = request.body as Compose;
    const content = toContent(compose);
    if (!compose.draft) checkRecipients(content);
    if (!(await store.replaceDraft(id, content))) throw new HttpError(404, "Draft not found");
    if (!compose.draft) {
      if (!(await store.transition(id, "drafts", "sent"))) throw new HttpError(404, "Draft not found");
      try {
        await deliver(content);
      } catch (error) {
        await store.transition(id, "sent", "drafts");
        throw error;
      }
    }
    response.json(await load(id));
  });

  router.patch("/:id", async (request, response) => {
    const { id } = request.params;
    const changes = request.body as Changes;
    const message = await load(id);
    if (message.folder === "drafts" && changes.folder && changes.folder !== "trash") {
      throw new HttpError(400, "A draft can only be moved to the trash");
    }
    await store.update(id, changes);
    response.json(await load(id));
  });

  router.post("/:id/restore", async (request, response) => {
    const { id } = request.params;
    await load(id);
    if (!(await store.restore(id))) throw new HttpError(400, "Only a message in the trash can be restored");
    response.json(await load(id));
  });

  router.delete("/:id", async (request, response) => {
    const message = await load(request.params.id);
    if (message.folder === "trash") await store.remove(message.id);
    else await store.update(message.id, { folder: "trash" });
    response.status(204).end();
  });

  return router;
};

export const trashRoutes = (store: MessageStore): Router => {
  const router = Router();

  router.delete("/", async (_request, response) => {
    response.json({ deleted: await store.emptyTrash() });
  });

  return router;
};
