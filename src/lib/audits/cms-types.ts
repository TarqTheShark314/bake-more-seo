import type { CmsProvider } from "@/lib/audits/types";

export type CmsApplyRequest = {
  provider: CmsProvider;
  url: string;
  field: "title" | "meta_description";
  value: string;
  mode: "draft" | "publish";
};

export type CmsApplyResult = {
  provider: CmsProvider;
  mode: "mock" | "live";
  published: boolean;
  wrote: boolean;
  externalId: string | null;
  preview: string;
};

export interface CmsConnector {
  provider: CmsProvider;
  mode: "mock" | "live";
  supportsDraft: boolean;
  apply(request: CmsApplyRequest): Promise<CmsApplyResult>;
}
