import { COMPANION_ENABLED,INTERACTIVE_ENABLED } from "./config.js";
import { createChannelRegistry } from "./channel-registry.js";
import { dispatchInteractive,telegramRoute,telegramNotificationRoute,reconcileNotification,terminalTelegram,interactiveHealth } from "./telegram-interactive.js";
export const notificationChannels=createChannelRegistry({companionEnabled:COMPANION_ENABLED,interactiveEnabled:INTERACTIVE_ENABLED,telegram:{
  route:telegramRoute,notificationRoute:telegramNotificationRoute,dispatch:dispatchInteractive,update:reconcileNotification,terminal:terminalTelegram,health:interactiveHealth
}});
