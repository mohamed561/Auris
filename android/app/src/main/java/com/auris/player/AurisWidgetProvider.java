package com.auris.player;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

public final class AurisWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "auris_widget";
    private static final String EXTRA_WIDGET_ACTION = "com.auris.player.widget_action";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) update(context, manager, id);
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, AurisWidgetProvider.class));
        for (int id : ids) update(context, manager, id);
    }

    private static void update(Context context, AppWidgetManager manager, int id) {
        SharedPreferences state = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean playing = state.getBoolean("playing", false);
        int duration = state.getInt("duration", 0);
        int position = state.getInt("position", 0);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.auris_widget);
        String title = state.getString("title", "AURIS");
        String author = state.getString("author", "Tap to open your library");
        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_author, author.isEmpty() ? "AURIS audiobook player" : author);
        views.setProgressBar(R.id.widget_progress, 100, duration == 0 ? 0 : Math.min(100, position * 100 / duration), false);
        views.setImageViewResource(R.id.widget_play_pause, playing ? R.drawable.ic_pause : R.drawable.ic_play);
        views.setContentDescription(R.id.widget_play_pause, playing ? "Pause audiobook" : "Play audiobook");
        views.setOnClickPendingIntent(R.id.widget_root, actionIntent(context, "open", id));
        views.setOnClickPendingIntent(R.id.widget_play_pause, actionIntent(context, playing ? "pause" : "play", id));
        views.setOnClickPendingIntent(R.id.widget_back, actionIntent(context, "back", id));
        views.setOnClickPendingIntent(R.id.widget_forward, actionIntent(context, "forward", id));
        manager.updateAppWidget(id, views);
    }

    private static PendingIntent actionIntent(Context context, String action, int widgetId) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction("com.auris.player.WIDGET_" + action.toUpperCase())
            .setData(android.net.Uri.parse("auris://widget/" + widgetId + "/" + action))
            .putExtra(EXTRA_WIDGET_ACTION, action);
        return PendingIntent.getActivity(
            context,
            widgetId * 10 + action.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
