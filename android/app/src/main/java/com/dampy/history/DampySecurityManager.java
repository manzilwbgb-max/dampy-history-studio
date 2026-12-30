package com.dampy.history;

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputFilter;
import android.text.InputType;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.concurrent.Executor;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Native Android security lock backed by AndroidKeyStore (AES-256-GCM) wrapping a
 * PBKDF2-HMAC-SHA256 PIN verifier. Raw PIN digits never enter WebView JS or SharedPreferences.
 *
 * Opt-in by default (disabled on clean install until the owner configures a PIN).
 */
final class DampySecurityManager {

    static final String PREFS_NAME = "dampy_security_v1";
    static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    static final String KEY_ALIAS = "dampy_pin_wrap_key";
    static final String KDF_ALG = "PBKDF2WithHmacSHA256";
    static final int PBKDF2_ITERATIONS = 120_000;
    static final int MAX_ATTEMPTS_BEFORE_LOCK = 5;
    static final long BASE_LOCKOUT_MS = 30_000L;
    static final long MAX_LOCKOUT_MS = 15L * 60L * 1000L;
    static final long BACKGROUND_RELOCK_MS = 30_000L;

    private static final String PREF_WRAPPED_IV = "wrapped_iv";
    private static final String PREF_WRAPPED_CT = "wrapped_ct";
    private static final String PREF_SECURE_SCREEN = "secure_screen";
    private static final String PREF_FAILED_ATTEMPTS = "failed_attempts";
    private static final String PREF_LOCKOUT_UNTIL_MS = "lockout_until_ms";
    private static final String TAG = "DampySecurity";
    private static final Pattern PIN_PATTERN = Pattern.compile("^[0-9]{4,8}$");
    private static final int GCM_TAG_BITS = 128;
    private static final int SALT_BYTES = 16;
    private static final int HASH_BITS = 256;

    private static final int EMERALD_DARK = 0xFF012820;
    private static final int EMERALD_PANEL = 0xFF084D3E;
    private static final int GOLD = 0xFFE5B35D;
    private static final int IVORY = 0xFFFAF7F0;
    private static final int MUTED = 0xFFC9D7D7;

    private static volatile boolean sessionUnlocked = true;
    private static volatile long lastPausedAtMs = 0L;

    private final Context appContext;
    private final SharedPreferences prefs;

    static final class VerifyResult {
        final boolean ok;
        final boolean lockedOut;
        final long retryAfterSec;
        final int attemptsRemaining;
        final String error;

        VerifyResult(boolean ok, boolean lockedOut, long retryAfterSec, int attemptsRemaining, String error) {
            this.ok = ok;
            this.lockedOut = lockedOut;
            this.retryAfterSec = retryAfterSec;
            this.attemptsRemaining = attemptsRemaining;
            this.error = error;
        }
    }

    DampySecurityManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    boolean isPinConfigured() {
        return prefs.contains(PREF_WRAPPED_IV) && prefs.contains(PREF_WRAPPED_CT);
    }

    boolean isLocked() {
        return isPinConfigured() && !sessionUnlocked;
    }

    boolean isSecureScreenEnabled() {
        return prefs.getBoolean(PREF_SECURE_SCREEN, false);
    }

    void setSecureScreenEnabled(boolean enabled) {
        prefs.edit().putBoolean(PREF_SECURE_SCREEN, enabled).apply();
    }

    void markPaused(long nowMs) {
        lastPausedAtMs = nowMs;
    }

    /** Enforces initial lock on cold launch when a PIN exists, or re-lock after background timeout. */
    void onForeground(long nowMs, boolean bypassRelockForExternalIntent) {
        if (!isPinConfigured()) {
            sessionUnlocked = true;
            return;
        }
        if (bypassRelockForExternalIntent) return;
        if (lastPausedAtMs > 0L && (nowMs - lastPausedAtMs) >= BACKGROUND_RELOCK_MS) {
            sessionUnlocked = false;
        }
    }

    void resetSessionForColdStart() {
        sessionUnlocked = !isPinConfigured();
        lastPausedAtMs = 0L;
    }

    void lockNow() {
        if (isPinConfigured()) {
            sessionUnlocked = false;
        }
    }

    void unlockSession() {
        sessionUnlocked = true;
        prefs.edit().putInt(PREF_FAILED_ATTEMPTS, 0).putLong(PREF_LOCKOUT_UNTIL_MS, 0L).apply();
    }

    void applyWindowFlag(Activity activity) {
        if (activity == null || activity.getWindow() == null) return;
        boolean protect = isSecureScreenEnabled() || isLocked();
        if (protect) {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    boolean isDeviceSecure() {
        KeyguardManager km = (KeyguardManager) appContext.getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isDeviceSecure();
    }

    boolean isKeystoreReady() {
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
            ks.load(null);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    int getFailedAttempts() {
        return prefs.getInt(PREF_FAILED_ATTEMPTS, 0);
    }

    long getLockoutRemainingSec(long nowMs) {
        long until = prefs.getLong(PREF_LOCKOUT_UNTIL_MS, 0L);
        if (until <= nowMs) return 0L;
        return Math.max(1L, (until - nowMs + 999L) / 1000L);
    }

    /** Configures or replaces the PIN verifier wrapped in AndroidKeyStore AES-256-GCM. */
    void configurePin(String pin) throws Exception {
        if (pin == null || !PIN_PATTERN.matcher(pin).matches()) {
            throw new IllegalArgumentException("PIN must be 4 to 8 digits.");
        }
        byte[] salt = new byte[SALT_BYTES];
        new SecureRandom().nextBytes(salt);
        char[] chars = pin.toCharArray();
        byte[] hash;
        try {
            hash = deriveKey(chars, salt, PBKDF2_ITERATIONS);
        } finally {
            Arrays.fill(chars, '\0');
        }
        JSONObject payload = new JSONObject();
        payload.put("v", 1);
        payload.put("kdf", KDF_ALG);
        payload.put("iter", PBKDF2_ITERATIONS);
        payload.put("salt", Base64.encodeToString(salt, Base64.NO_WRAP));
        payload.put("hash", Base64.encodeToString(hash, Base64.NO_WRAP));
        Arrays.fill(hash, (byte) 0);

        SecretKey wrapKey = getOrCreateWrapKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, wrapKey);
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));
        prefs.edit()
                .putString(PREF_WRAPPED_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(PREF_WRAPPED_CT, Base64.encodeToString(ct, Base64.NO_WRAP))
                .putInt(PREF_FAILED_ATTEMPTS, 0)
                .putLong(PREF_LOCKOUT_UNTIL_MS, 0L)
                .commit();
        sessionUnlocked = true;
    }

    VerifyResult verifyPin(String pin) {
        return verifyPin(pin, System.currentTimeMillis());
    }

    VerifyResult verifyPin(String pin, long nowMs) {
        if (!isPinConfigured()) {
            sessionUnlocked = true;
            return new VerifyResult(true, false, 0L, MAX_ATTEMPTS_BEFORE_LOCK, null);
        }
        long waitSec = getLockoutRemainingSec(nowMs);
        if (waitSec > 0L) {
            return new VerifyResult(false, true, waitSec, 0,
                    "Too many incorrect attempts. Try again in " + waitSec + "s.");
        }
        if (pin == null || !PIN_PATTERN.matcher(pin).matches()) {
            return recordFailure(nowMs, "Enter a 4 to 8 digit PIN.");
        }
        try {
            byte[] iv = Base64.decode(prefs.getString(PREF_WRAPPED_IV, ""), Base64.NO_WRAP);
            byte[] ct = Base64.decode(prefs.getString(PREF_WRAPPED_CT, ""), Base64.NO_WRAP);
            SecretKey wrapKey = loadExistingWrapKey();
            if (wrapKey == null) {
                return new VerifyResult(false, false, 0L, 0, "KEYSTORE_UNAVAILABLE");
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, wrapKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plain = cipher.doFinal(ct);
            JSONObject payload = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            Arrays.fill(plain, (byte) 0);

            byte[] salt = Base64.decode(payload.getString("salt"), Base64.NO_WRAP);
            byte[] expected = Base64.decode(payload.getString("hash"), Base64.NO_WRAP);
            int iter = Math.max(10_000, payload.optInt("iter", PBKDF2_ITERATIONS));
            char[] chars = pin.toCharArray();
            byte[] actual;
            try {
                actual = deriveKey(chars, salt, iter);
            } finally {
                Arrays.fill(chars, '\0');
            }
            boolean match = MessageDigest.isEqual(expected, actual);
            Arrays.fill(expected, (byte) 0);
            Arrays.fill(actual, (byte) 0);
            if (match) {
                unlockSession();
                return new VerifyResult(true, false, 0L, MAX_ATTEMPTS_BEFORE_LOCK, null);
            }
            return recordFailure(nowMs, "Incorrect PIN.");
        } catch (Exception e) {
            Log.e(TAG, "PIN verification failed", e);
            return new VerifyResult(false, false, 0L, 0, "Security verification failed (" + e.getClass().getSimpleName() + ").");
        }
    }

    private VerifyResult recordFailure(long nowMs, String baseMsg) {
        int fails = prefs.getInt(PREF_FAILED_ATTEMPTS, 0) + 1;
        SharedPreferences.Editor ed = prefs.edit().putInt(PREF_FAILED_ATTEMPTS, fails);
        if (fails >= MAX_ATTEMPTS_BEFORE_LOCK) {
            int shift = Math.min(6, fails - MAX_ATTEMPTS_BEFORE_LOCK);
            long lockoutMs = Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * (1L << shift));
            long until = nowMs + lockoutMs;
            ed.putLong(PREF_LOCKOUT_UNTIL_MS, until).commit();
            long waitSec = Math.max(1L, (lockoutMs + 999L) / 1000L);
            return new VerifyResult(false, true, waitSec, 0,
                    baseMsg + " Locked for " + waitSec + "s after " + fails + " failed attempts.");
        }
        ed.commit();
        int remaining = Math.max(0, MAX_ATTEMPTS_BEFORE_LOCK - fails);
        return new VerifyResult(false, false, 0L, remaining,
                baseMsg + " " + remaining + " attempt(s) left before lockout.");
    }

    void removePin() {
        prefs.edit()
                .remove(PREF_WRAPPED_IV)
                .remove(PREF_WRAPPED_CT)
                .putInt(PREF_FAILED_ATTEMPTS, 0)
                .putLong(PREF_LOCKOUT_UNTIL_MS, 0L)
                .commit();
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) {
                ks.deleteEntry(KEY_ALIAS);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not delete keystore alias", e);
        }
        sessionUnlocked = true;
    }

    String getStatusJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("available", true);
            obj.put("native", true);
            obj.put("pinConfigured", isPinConfigured());
            obj.put("locked", isLocked());
            obj.put("secureScreen", isSecureScreenEnabled());
            obj.put("deviceSecure", isDeviceSecure());
            obj.put("biometricApiAvailable", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P);
            obj.put("keystoreReady", isKeystoreReady());
            obj.put("failedAttempts", getFailedAttempts());
            obj.put("lockoutRemainingSec", getLockoutRemainingSec(System.currentTimeMillis()));
            obj.put("kdf", KDF_ALG);
            obj.put("cipher", "AES/GCM/NoPadding");
            obj.put("note", "Opt-in AndroidKeyStore + PBKDF2 lock. Biometric sensor hardware requires physical-phone QA.");
        } catch (JSONException ignored) { }
        return obj.toString();
    }

    private static SecretKey loadExistingWrapKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) return null;
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    private static SecretKey getOrCreateWrapKey() throws Exception {
        SecretKey existing = loadExistingWrapKey();
        if (existing != null) return existing;
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private static byte[] deriveKey(char[] pinChars, byte[] salt, int iterations) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PBEKeySpec spec = new PBEKeySpec(pinChars, salt, iterations, HASH_BITS);
            try {
                return SecretKeyFactory.getInstance(KDF_ALG).generateSecret(spec).getEncoded();
            } finally {
                spec.clearPassword();
            }
        }
        // RFC 2898 PBKDF2-HMAC-SHA256 fallback for API 24-25 where SecretKeyFactory lacks HmacSHA256.
        byte[] pwBytes = new String(pinChars).getBytes(StandardCharsets.UTF_8);
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(pwBytes, "HmacSHA256"));
            byte[] block = new byte[salt.length + 4];
            System.arraycopy(salt, 0, block, 0, salt.length);
            block[salt.length + 3] = 1;
            byte[] u = mac.doFinal(block);
            byte[] out = Arrays.copyOf(u, u.length);
            for (int i = 1; i < iterations; i++) {
                u = mac.doFinal(u);
                for (int j = 0; j < out.length; j++) out[j] ^= u[j];
            }
            return out;
        } finally {
            Arrays.fill(pwBytes, (byte) 0);
        }
    }

    @TargetApi(Build.VERSION_CODES.P)
    void tryBiometricPrompt(Activity activity, Runnable onUnlocked, Runnable onFallbackToPin) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || !isDeviceSecure()) {
            onFallbackToPin.run();
            return;
        }
        try {
            Executor mainExec = command -> activity.runOnUiThread(command);
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                    .setTitle("Unlock DAMPY Studio")
                    .setSubtitle("Verify identity to open local drafts");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(
                        android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
                                | android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
            } else {
                builder.setNegativeButton("Use PIN", mainExec, (d, w) -> onFallbackToPin.run());
            }
            BiometricPrompt prompt = builder.build();
            CancellationSignal signal = new CancellationSignal();
            prompt.authenticate(signal, mainExec, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    unlockSession();
                    applyWindowFlag(activity);
                    onUnlocked.run();
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    onFallbackToPin.run();
                }
            });
        } catch (RuntimeException e) {
            Log.w(TAG, "BiometricPrompt unavailable; falling back to PIN", e);
            onFallbackToPin.run();
        }
    }

    /** Creates an opaque native emerald overlay blocking app contents while locked. */
    View buildLockOverlay(Activity activity, Runnable onUnlocked) {
        FrameLayout overlay = new FrameLayout(activity);
        overlay.setBackgroundColor(EMERALD_DARK);
        overlay.setClickable(true);
        overlay.setFocusable(true);

        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        int pad = Math.round(28 * activity.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        TextView brand = new TextView(activity);
        brand.setText("DAMPY STUDIO");
        brand.setTextColor(GOLD);
        brand.setTextSize(14);
        brand.setLetterSpacing(0.18f);
        brand.setTypeface(Typeface.DEFAULT_BOLD);
        brand.setGravity(Gravity.CENTER);
        box.addView(brand);

        TextView heading = new TextView(activity);
        heading.setText("Studio Locked");
        heading.setTextColor(IVORY);
        heading.setTextSize(26);
        heading.setTypeface(Typeface.SERIF, Typeface.BOLD);
        heading.setGravity(Gravity.CENTER);
        heading.setPadding(0, pad / 2, 0, pad / 4);
        box.addView(heading);

        TextView sub = new TextView(activity);
        sub.setText("Verify with your native PIN or device lock. PIN digits never pass through WebView JavaScript.");
        sub.setTextColor(MUTED);
        sub.setTextSize(14);
        sub.setGravity(Gravity.CENTER);
        sub.setPadding(0, 0, 0, pad);
        box.addView(sub);

        Button pinBtn = styledButton(activity, "Unlock with PIN", true);
        pinBtn.setOnClickListener(v -> showUnlockDialog(activity, onUnlocked));
        box.addView(pinBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && isDeviceSecure()) {
            View gap = new View(activity);
            box.addView(gap, 1, pad / 2);
            Button bioBtn = styledButton(activity, "Use Biometric / Device Lock", false);
            bioBtn.setOnClickListener(v -> tryBiometricPrompt(activity, onUnlocked,
                    () -> showUnlockDialog(activity, onUnlocked)));
            box.addView(bioBtn, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        overlay.addView(box, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        return overlay;
    }

    private static Button styledButton(Activity activity, String text, boolean primary) {
        Button b = new Button(activity);
        b.setText(text);
        b.setAllCaps(false);
        b.setMinHeight(Math.round(52 * activity.getResources().getDisplayMetrics().density));
        b.setTextColor(primary ? EMERALD_DARK : IVORY);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(14 * activity.getResources().getDisplayMetrics().density);
        bg.setColor(primary ? GOLD : EMERALD_PANEL);
        if (!primary) bg.setStroke(2, GOLD);
        b.setBackground(bg);
        return b;
    }

    void showSecurityDialog(Activity activity, Runnable onChanged) {
        boolean configured = isPinConfigured();
        boolean secureScreen = isSecureScreenEnabled();
        String[] options = configured
                ? new String[]{
                        "Lock Studio Now",
                        "Change PIN (4–8 digits)",
                        secureScreen ? "Disable Screenshot Block (FLAG_SECURE)" : "Enable Screenshot Block (FLAG_SECURE)",
                        "Remove PIN Lock"
                }
                : new String[]{
                        "Enable Native PIN Lock (4–8 digits)",
                        secureScreen ? "Disable Screenshot Block (FLAG_SECURE)" : "Enable Screenshot Block (FLAG_SECURE)"
                };
        new AlertDialog.Builder(activity)
                .setTitle("Native Security Lock (AndroidKeyStore)")
                .setItems(options, (dialog, which) -> {
                    if (!configured) {
                        if (which == 0) showSetPinDialog(activity, onChanged);
                        else {
                            setSecureScreenEnabled(!secureScreen);
                            applyWindowFlag(activity);
                            Toast.makeText(activity,
                                    !secureScreen ? "Screenshot blocking enabled." : "Screenshot blocking disabled.",
                                    Toast.LENGTH_SHORT).show();
                            onChanged.run();
                        }
                    } else {
                        if (which == 0) {
                            lockNow();
                            applyWindowFlag(activity);
                            onChanged.run();
                        } else if (which == 1) {
                            showSetPinDialog(activity, onChanged);
                        } else if (which == 2) {
                            setSecureScreenEnabled(!secureScreen);
                            applyWindowFlag(activity);
                            onChanged.run();
                        } else if (which == 3) {
                            showConfirmRemoveDialog(activity, onChanged);
                        }
                    }
                })
                .setNegativeButton("Close", null)
                .show();
    }

    private EditText makePinInput(Activity activity, String hint) {
        EditText input = new EditText(activity);
        input.setHint(hint);
        input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(8)});
        input.setSingleLine(true);
        return input;
    }

    private void showSetPinDialog(Activity activity, Runnable onChanged) {
        LinearLayout wrap = new LinearLayout(activity);
        wrap.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        wrap.setPadding(pad, pad / 2, pad, 0);
        EditText first = makePinInput(activity, "New PIN (4–8 digits)");
        EditText second = makePinInput(activity, "Confirm PIN");
        wrap.addView(first);
        wrap.addView(second);
        new AlertDialog.Builder(activity)
                .setTitle("Set Native Studio PIN")
                .setMessage("Stored only as an AndroidKeyStore AES-256-GCM wrapped PBKDF2-HMAC-SHA256 verifier.")
                .setView(wrap)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save PIN", (d, w) -> {
                    String p1 = first.getText().toString();
                    String p2 = second.getText().toString();
                    if (!PIN_PATTERN.matcher(p1).matches()) {
                        Toast.makeText(activity, "PIN must be 4 to 8 digits.", Toast.LENGTH_LONG).show();
                        return;
                    }
                    if (!p1.equals(p2)) {
                        Toast.makeText(activity, "PIN entries did not match.", Toast.LENGTH_LONG).show();
                        return;
                    }
                    try {
                        configurePin(p1);
                        applyWindowFlag(activity);
                        Toast.makeText(activity, "Native PIN lock enabled.", Toast.LENGTH_SHORT).show();
                        onChanged.run();
                    } catch (Exception e) {
                        Log.e(TAG, "Failed to configure PIN", e);
                        Toast.makeText(activity, "Could not configure Keystore PIN: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                })
                .show();
    }

    private void showConfirmRemoveDialog(Activity activity, Runnable onChanged) {
        EditText input = makePinInput(activity, "Current PIN to remove lock");
        LinearLayout wrap = new LinearLayout(activity);
        wrap.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        wrap.setPadding(pad, pad / 2, pad, 0);
        wrap.addView(input);
        new AlertDialog.Builder(activity)
                .setTitle("Remove PIN Lock")
                .setView(wrap)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Remove", (d, w) -> {
                    VerifyResult res = verifyPin(input.getText().toString());
                    if (res.ok) {
                        removePin();
                        applyWindowFlag(activity);
                        Toast.makeText(activity, "Native PIN lock removed.", Toast.LENGTH_SHORT).show();
                        onChanged.run();
                    } else {
                        Toast.makeText(activity, res.error, Toast.LENGTH_LONG).show();
                    }
                })
                .show();
    }

    void showUnlockDialog(Activity activity, Runnable onUnlocked) {
        EditText input = makePinInput(activity, "Enter 4–8 digit PIN");
        LinearLayout wrap = new LinearLayout(activity);
        wrap.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        wrap.setPadding(pad, pad / 2, pad, 0);
        wrap.addView(input);
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("Unlock DAMPY Studio")
                .setCancelable(false)
                .setView(wrap)
                .setPositiveButton("Unlock", (d, w) -> {
                    VerifyResult res = verifyPin(input.getText().toString());
                    if (res.ok) {
                        applyWindowFlag(activity);
                        onUnlocked.run();
                    } else {
                        Toast.makeText(activity, res.error, Toast.LENGTH_LONG).show();
                    }
                })
                .setNegativeButton("Cancel", null)
                .create();
        dialog.show();
    }
}
