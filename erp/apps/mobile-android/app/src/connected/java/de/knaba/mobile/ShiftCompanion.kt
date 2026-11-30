package de.knaba.mobile

import android.content.Context
import android.content.Intent

internal fun shiftCompanionIntent(context: Context): Intent? = Intent(context, MainActivity::class.java)
