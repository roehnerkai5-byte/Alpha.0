package de.lernos.app;

import android.app.Notification;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Empfängt WhatsApp-Benachrichtigungen für ausgewählte Chats im Stumm-Modus
 * und leitet nur freigegebene Chats lautlos an LernOS weiter (ohne Töne abzuspielen).
 */
public class WhatsAppNotificationListener extends NotificationListenerService {

    public static final String ACTION_WHATSAPP_SILENT_MSG = "de.lernos.app.WHATSAPP_SILENT_MSG";
    public static final String PREFS_NAME = "lernos_wa_prefs";
    public static final String KEY_SELECTED_TITLES = "selected_titles_json";

    private static final String WA_PACKAGE = "com.whatsapp";
    private static final String WA_BUSINESS_PACKAGE = "com.whatsapp.w4b";

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (!WA_PACKAGE.equals(pkg) && !WA_BUSINESS_PACKAGE.equals(pkg)) {
            return;
        }

        Notification notification = sbn.getNotification();
        if (notification == null || notification.extras == null) return;

        // Ignore ongoing summary/group-header notifications or silent system notices
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) {
            return;
        }

        Bundle extras = notification.extras;
        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE);
        if (titleCs == null || titleCs.length() == 0) {
            titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        }
        CharSequence textCs = extras.getCharSequence(Notification.EXTRA_TEXT);
        if (titleCs == null || textCs == null) return;

        String chatTitle = titleCs.toString().trim();
        String text = textCs.toString().trim();
        if (chatTitle.isEmpty() || text.isEmpty()) return;

        // Ignore summary lines like "3 new messages"
        if ("WhatsApp".equalsIgnoreCase(chatTitle)) return;

        Set<String> allowed = loadSelectedTitles();
        if (allowed.isEmpty()) return;

        String lowerTitle = chatTitle.toLowerCase(Locale.ROOT);
        boolean matched = false;
        for (String target : allowed) {
            if (lowerTitle.contains(target) || target.contains(lowerTitle)) {
                matched = true;
                break;
            }
        }
        if (!matched) return;

        String sender = chatTitle;
        CharSequence subSender = extras.getCharSequence(Notification.EXTRA_SUB_TEXT);
        int colonIdx = text.indexOf(": ");
        if (colonIdx > 0 && colonIdx < 40) {
            sender = text.substring(0, colonIdx).trim();
            text = text.substring(colonIdx + 2).trim();
        } else if (subSender != null && subSender.length() > 0) {
            sender = subSender.toString().trim();
        }

        Intent broadcast = new Intent(ACTION_WHATSAPP_SILENT_MSG);
        broadcast.setPackage(getPackageName());
        broadcast.putExtra("id", "wa_apk_" + sbn.getPostTime() + "_" + Math.abs((chatTitle + text).hashCode()));
        broadcast.putExtra("chatTitle", chatTitle);
        broadcast.putExtra("sender", sender);
        broadcast.putExtra("text", text);
        broadcast.putExtra("timestamp", sbn.getPostTime());
        sendBroadcast(broadcast);
    }

    private Set<String> loadSelectedTitles() {
        Set<String> set = new HashSet<>();
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String raw = prefs.getString(KEY_SELECTED_TITLES, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String entry = arr.optString(i, "").trim().toLowerCase(Locale.ROOT);
                if (!entry.isEmpty()) {
                    set.add(entry);
                }
            }
        } catch (Exception ignored) {
        }
        return set;
    }
}
