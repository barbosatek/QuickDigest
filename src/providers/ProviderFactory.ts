import type { ChatEngine } from "../chat/ChatEngine";
import { ChromeChatEngine } from "../chat/ChromeChatEngine";
import { CustomEndpointChatEngine } from "../custom-endpoint/CustomEndpointChatEngine";
import { CustomEndpointSummaryEngine } from "../custom-endpoint/CustomEndpointSummaryEngine";
import { ChromeScoreEngine } from "../score/ChromeScoreEngine";
import { CustomEndpointScoreEngine } from "../score/CustomEndpointScoreEngine";
import type { ArticleScoreEngine } from "../score/ScoreTypes";
import {
  endpointPermissionPattern,
  isEndpointComplete,
  type Settings,
} from "../settings/Settings";
import { UserFacingError } from "../shared/UserFacingError";
import {
  ChromeSummaryEngine,
  type ChromeAiRuntime,
} from "../summarize/ChromeSummaryEngine";
import type { SummaryEngine } from "../summarize/SummaryTypes";

export interface ProviderBundle {
  summary: SummaryEngine;
  chat: ChatEngine;
  score: ArticleScoreEngine;
}

export interface ProviderFactoryDeps {
  chromeRuntime?: ChromeAiRuntime;
  fetchImpl?: typeof fetch;
  hasOriginPermission?: (originPattern: string) => Promise<boolean>;
}

async function defaultHasOriginPermission(originPattern: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [originPattern] });
}

export async function enginesFor(
  settings: Settings,
  deps: ProviderFactoryDeps = {},
): Promise<ProviderBundle> {
  if (settings.provider === "custom") {
    if (!isEndpointComplete(settings.endpoint)) {
      throw new UserFacingError(
        "Configure your Custom endpoint URL and model in Settings before summarizing.",
      );
    }
    const originPattern = endpointPermissionPattern(settings.endpoint.url);
    const hasPermission = deps.hasOriginPermission ?? defaultHasOriginPermission;
    if (!(await hasPermission(originPattern))) {
      throw new UserFacingError(
        `Permission for ${originPattern} is missing. Save your endpoint in Settings to grant access.`,
      );
    }
    return {
      summary: new CustomEndpointSummaryEngine(
        settings.endpoint,
        settings.summaryTemplate,
        deps.fetchImpl,
      ),
      chat: new CustomEndpointChatEngine(
        settings.endpoint,
        settings.chatTemplate,
        deps.fetchImpl,
      ),
      score: new CustomEndpointScoreEngine(settings.endpoint, deps.fetchImpl),
    };
  }

  return {
    summary: new ChromeSummaryEngine(settings.summaryTemplate, deps.chromeRuntime),
    chat: new ChromeChatEngine(
      settings.chatTemplate,
      settings.summaryLanguage,
      deps.chromeRuntime,
    ),
    score: new ChromeScoreEngine(deps.chromeRuntime),
  };
}
