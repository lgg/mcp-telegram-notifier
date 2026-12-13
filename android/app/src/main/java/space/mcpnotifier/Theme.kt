package space.mcpnotifier

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

// Semantic Material color roles are centralized for future user-selectable palettes.
internal fun notifierColorScheme(dark:Boolean)=if(dark)darkColorScheme(background=Color.Black,surface=Color.Black,surfaceVariant=Color(0xFF202124),onSurfaceVariant=Color(0xFFD8D8DA),primary=Color(0xFFE0E0E0),onPrimary=Color.Black,secondary=Color(0xFFBDBDBD),onBackground=Color.White,onSurface=Color.White)else lightColorScheme(background=Color.White,surface=Color.White,surfaceVariant=Color(0xFFF0F0F0),onSurfaceVariant=Color(0xFF404040),primary=Color(0xFF303030),onPrimary=Color.White,secondary=Color(0xFF555555),onBackground=Color(0xFF151515),onSurface=Color(0xFF151515))
