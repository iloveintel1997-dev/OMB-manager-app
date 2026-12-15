# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers @kotlinx.serialization.Serializable class com.omybuds.manager.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.omybuds.manager.**$$serializer { *; }
# Retrofit
-keepattributes Signature, Exceptions
-keep,allowobfuscation,allowshrinking interface retrofit2.Call
-keep,allowobfuscation,allowshrinking class kotlin.coroutines.Continuation
# Keep names readable in crash reports and keep API models intact (serialization / Retrofit).
-dontobfuscate
-keep class com.omybuds.manager.data.api.** { *; }
-keep interface com.omybuds.manager.data.api.OmbApi { *; }
