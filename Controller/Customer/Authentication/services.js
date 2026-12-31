const globalConstants = require("../../../Utils/globalConstants");
const { STATUS_CODES, ROLES, KEY_TYPE_PREFIXES, STATUS } = globalConstants;
const {
  hashPassword,
  comparePassword,
  getJwtToken,
} = require("../../../Utils/commonFunction");
const crypto = require("crypto");
const { createMail } = require("../../../Utils/mailer");
const {
  getVerificationCodeTemplate,
} = require("../../../Utils/emailTemplates/verificationCodeTemplate");
const {
  getWelcomeTemplate,
} = require("../../../Utils/emailTemplates/welcomeTemplate");
const throwError = require("../../../Utils/throwError");
const Otp = require("../../../Models/Otp");
const User = require("../../../Models/User");
const CountRTags = require("../../../Models/CountRTags");
const redisClient = require("./../../../redis");
const notificationSettings = require("../../../Models/notificationSettings");
const FavouriteEntity = require("../../../Models/FavouriteEntity");
const FavouriteItem = require("../../../Models/FavouriteItem");
const Cards = require("../../../Models/Cards");
const Location = require("../../../Models/Location");
const CustomerOrderReport = require("../../../Models/CustomerOrderReport");
const UserFeedback = require("../../../Models/UserFeedback");
const UserAppFeedback = require("../../../Models/UserAppFeedback");
const Order = require("../../../Models/Order");
const StripePayment = require("../../../Models/Stripe");
const { t, getLanguageFromRequest } = require("../../../Utils/translator");
const { io } = require("../../../app");
const {
  normalizeCountag,
  countagFormatError,
  countagNamePart,
} = require("../../../Utils/countag");
const jwt = require("jsonwebtoken");
const { SECRET_KEY } = require("../../../Utils/commonFunction");
const {
  verifyAppleIdentityToken,
  AppleTokenError,
} = require("../../../Utils/appleAuth");

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const NAME_MAX_LENGTH = 60;

// «Vor- und Nachname» is one field since the 1.0.3 sign-up (client sheet
// 11 Dec 2026): the first word is the first name, the rest the last name.
const splitFullName = (raw) => {
  const words = String(raw || "")
    .trim()
    .slice(0, NAME_MAX_LENGTH)
    .split(/\s+/)
    .filter(Boolean);
  return { firstName: words[0] || "", lastName: words.slice(1).join(" ") };
};

const cleanName = (raw) =>
  typeof raw === "string" ? raw.trim().slice(0, NAME_MAX_LENGTH) : "";

const findActiveCustomerByEmail = (email, projection) =>
  User.findOne(
    { email, status: STATUS.ACTIVE, role: ROLES.CUSTOMER },
    projection,
  ).lean();

const startSession = async (user) => {
  const token = getJwtToken(user, true);
  await redisClient.set(`${KEY_TYPE_PREFIXES.USER_TOKEN}:${user._id}`, "1");
  return token;
};

// The new account: settings, welcome mail, admin dashboard ping, session.
const createCustomer = async (
  { email, firstName, lastName, password, countrTag, appleId },
  lang,
) => {
  const fullName = [firstName, lastName].filter(Boolean).join(" ");
  const userObj = await User.create({
    role: ROLES.CUSTOMER,
    fullName,
    firstName,
    lastName,
    email,
    ...(password ? { password: await hashPassword(password) } : {}),
    ...(appleId ? { appleId } : {}),
    status: STATUS.ACTIVE,
    countrTag,
  });

  await notificationSettings.create({
    userId: userObj._id,
    isEmailOn: true,
    isPushOn: true,
    isPromotionalOn: false, // advertising only with active consent
  });

  // Welcome email (registration succeeds even if it fails).
  if (email) {
    try {
      const safeName = firstName || "";
      createMail({
        to: email,
        subject: `${t("EMAIL_WELCOME_CUSTOMER_SUBJECT", lang)} 🎉`,
        html: getWelcomeTemplate(safeName, lang),
        text: `${t("EMAIL_WELCOME_CUSTOMER_GREETING", lang)}${safeName ? ` ${safeName}` : ""}! ${t("EMAIL_WELCOME_CUSTOMER_INTRO", lang)}`,
      });
    } catch (error) {
      console.error(`❌ Error sending welcome email to ${email}:`, error.message);
    }
  }

  // Notify admin dashboard — new user registered
  try {
    io.to("admin_room").emit("adminDashboardUpdate", {
      action: "new_user",
      userId: userObj._id.toString(),
      name: fullName || countrTag,
    });
  } catch (err) {
    console.error("Admin socket emit error:", err.message);
  }

  const user = userObj.toObject();
  delete user.password;
  const token = await startSession(user);
  return { userObj: user, token };
};

const assertCountagFree = async (countrTag, lang) => {
  if (countagFormatError(countrTag)) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("COUNTR_TAG_INVALID", lang),
    });
  }
  if (await User.exists({ countrTag, status: STATUS.ACTIVE })) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("COUNTR_TAG_ALREADY_EXISTS", lang),
      code: "COUNTR_TAG_ALREADY_EXISTS",
    });
  }
};

// E-mail sign-up (screen 2 «Fast geschafft»): name, password, Countag.
// No code by e-mail: the password is the only credential.
module.exports.register = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { email, password } = req.body;
  const emailLower = (email || "").trim().toLowerCase();
  // Same normalisation + format rules as the live check (GET countag-available).
  const countrTag = normalizeCountag(req.body.countrTag);
  // New app: one «fullName» field; older apps send firstName + lastName.
  const names =
    typeof req.body.fullName === "string"
      ? splitFullName(req.body.fullName)
      : {
          firstName: cleanName(req.body.firstName),
          lastName: cleanName(req.body.lastName),
        };

  if (!EMAIL_REGEX.test(emailLower)) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CUSTOMER_INVALID_EMAIL", lang),
    });
  }
  if (typeof password !== "string" || password.trim().length < 8) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CUSTOMER_PASSWORD_TOO_SHORT", lang),
    });
  }
  if (await findActiveCustomerByEmail(emailLower, { _id: 1 })) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CUSTOMER_ALREADY_REGISTERED_EMAIL", lang),
      code: "EMAIL_TAKEN",
    });
  }
  await assertCountagFree(countrTag, lang);

  return createCustomer(
    {
      email: emailLower,
      ...names,
      password: password.trim(),
      countrTag,
    },
    lang,
  );
};

/**
 * Sign-up screen 1 («Weiter»): is the address free for a new account?
 * { email, available, reason: null | "INVALID" | "TAKEN" }
 */
module.exports.isEmailAvailable = async (raw) => {
  const email = String(raw || "").trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    return { email, available: false, reason: "INVALID" };
  }
  const taken = await findActiveCustomerByEmail(email, { _id: 1 });
  return { email, available: !taken, reason: taken ? "TAKEN" : null };
};

module.exports.login = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { email, password } = req.body;
  const emailLower = (email || "").trim().toLowerCase();
  const userProjection = {
    role: 1,
    firstName: 1,
    lastName: 1,
    email: 1,
    password: 1,
    contactNumber: 1,
    // Goes into the token, so create-order needs no extra user lookup.
    countrTag: 1,
  };

  const user = await User.findOne(
    { email: emailLower, role: ROLES.CUSTOMER, status: STATUS.ACTIVE },
    { ...userProjection, status: 1 },
  ).lean();

  // Unknown address and wrong password get the same answer (client sheet
  // 11 Dec 2026): otherwise anyone could find out which addresses have an
  // account. Accounts made with Apple have no password until one is set
  // via «Passwort vergessen».
  const wrongCredentials = () =>
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("CUSTOMER_INVALID_CREDENTIALS", lang),
      code: "INVALID_CREDENTIALS",
    });

  if (!user || !user.password || typeof password !== "string" || !password) {
    wrongCredentials();
  }

  if (user.status === STATUS.BLOCKED) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("CUSTOMER_BLOCKED_BY_ADMIN", lang),
    });
  }

  if (user.role !== ROLES.CUSTOMER) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("CUSTOMER_ONLY_LOGIN", lang),
    });
  }

  const isPasswordValid = await comparePassword(password, user.password);
  if (!isPasswordValid) wrongCredentials();

  const token = await startSession(user);
  delete user.password;
  return { user, token };
};

// ---- Sign in with Apple (iPhone) -------------------------------------------

const SOCIAL_SIGNUP_PURPOSE = "social-signup";
const SOCIAL_SIGNUP_TTL = "30m";
// Apple sends the name only on the very first sign-in: kept until the account
// exists, so it survives a guest leaving screen 3 and coming back later.
const appleNameKey = (sub) => `appleName:${sub}`;
const APPLE_NAME_TTL_SECONDS = 90 * 24 * 60 * 60;

const LOGIN_PROJECTION = {
  role: 1,
  firstName: 1,
  lastName: 1,
  email: 1,
  contactNumber: 1,
  countrTag: 1,
  appleId: 1,
};

/**
 * POST /apple { identityToken, rawNonce?, firstName?, lastName? }
 * - known Apple account, or an account with the same e-mail (linked now):
 *   { token, user }
 * - otherwise no account yet: { needsCountag, signupToken, email, firstName,
 *   lastName } — screen 3 only asks for the Countag.
 */
module.exports.appleSignIn = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { identityToken, rawNonce } = req.body || {};
  let apple;
  try {
    apple = await verifyAppleIdentityToken(identityToken, rawNonce);
  } catch (error) {
    console.error("Apple sign-in rejected:", error.message);
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("CUSTOMER_APPLE_SIGN_IN_FAILED", lang),
      code: "APPLE_TOKEN_INVALID",
    });
  }

  const sentName = {
    firstName: cleanName(req.body.firstName),
    lastName: cleanName(req.body.lastName),
  };
  if (sentName.firstName || sentName.lastName) {
    await redisClient.set(
      appleNameKey(apple.sub),
      JSON.stringify(sentName),
      { EX: APPLE_NAME_TTL_SECONDS },
    );
  }

  let user = await User.findOne(
    { appleId: apple.sub, role: ROLES.CUSTOMER, status: STATUS.ACTIVE },
    LOGIN_PROJECTION,
  ).lean();
  if (!user && apple.email) {
    // Same person as an existing account: open that one, never a second.
    user = await findActiveCustomerByEmail(apple.email, LOGIN_PROJECTION);
    if (user) {
      await User.updateOne({ _id: user._id }, { $set: { appleId: apple.sub } });
      user.appleId = apple.sub;
    }
  }
  if (user) {
    const token = await startSession(user);
    return { token, user };
  }

  let name = sentName;
  if (!name.firstName && !name.lastName) {
    const stored = await redisClient.get(appleNameKey(apple.sub));
    if (stored) {
      try {
        name = { ...name, ...JSON.parse(stored) };
      } catch (_) {
        /* ignore a broken entry */
      }
    }
  }
  const signupToken = jwt.sign(
    {
      purpose: SOCIAL_SIGNUP_PURPOSE,
      provider: "apple",
      sub: apple.sub,
      email: apple.email,
      firstName: name.firstName || "",
      lastName: name.lastName || "",
    },
    SECRET_KEY,
    { expiresIn: SOCIAL_SIGNUP_TTL },
  );
  return {
    needsCountag: true,
    signupToken,
    provider: "apple",
    email: apple.email,
    firstName: name.firstName || "",
    lastName: name.lastName || "",
  };
};

/**
 * POST /social-register { signupToken, countrTag } — screen 3 of the Apple
 * path: creates the account (no password) and signs in.
 */
module.exports.socialRegister = async (req) => {
  const lang = getLanguageFromRequest(req);
  let claims;
  try {
    claims = jwt.verify(String(req.body?.signupToken || ""), SECRET_KEY);
  } catch (error) {
    claims = null;
  }
  if (!claims || claims.purpose !== SOCIAL_SIGNUP_PURPOSE || !claims.sub) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("CUSTOMER_SOCIAL_SIGNUP_EXPIRED", lang),
      code: "SIGNUP_TOKEN_INVALID",
    });
  }

  // Signed in with Apple on another phone meanwhile, or the address got an
  // account: open that one instead of creating a second.
  let user = await User.findOne(
    { appleId: claims.sub, role: ROLES.CUSTOMER, status: STATUS.ACTIVE },
    LOGIN_PROJECTION,
  ).lean();
  if (!user && claims.email) {
    user = await findActiveCustomerByEmail(claims.email, LOGIN_PROJECTION);
    if (user) {
      await User.updateOne({ _id: user._id }, { $set: { appleId: claims.sub } });
    }
  }
  if (user) {
    const token = await startSession(user);
    return { userObj: user, token, existing: true };
  }

  const countrTag = normalizeCountag(req.body?.countrTag);
  await assertCountagFree(countrTag, lang);
  const result = await createCustomer(
    {
      email: claims.email || null,
      firstName: claims.firstName || "",
      lastName: claims.lastName || "",
      countrTag,
      appleId: claims.sub,
    },
    lang,
  );
  await redisClient.del(appleNameKey(claims.sub)).catch(() => {});
  return result;
};

module.exports.AppleTokenError = AppleTokenError;

/**
 * Live Countag check while typing on «Konto erstellen» (design sheet 02).
 * Returns { countag, available, reason } — reason: null | "TAKEN" | "EMPTY" |
 * "TOO_LONG" | "INVALID_CHARS". Uses the same rules as `register`.
 */
module.exports.isCountagAvailable = async (raw) => {
  const countag = normalizeCountag(raw);
  const formatError = countagFormatError(countag);
  if (formatError) return { countag, available: false, reason: formatError };
  const taken = await User.exists({ countrTag: countag, status: STATUS.ACTIVE });
  return {
    countag,
    available: !taken,
    reason: taken ? "TAKEN" : null,
  };
};

module.exports.checkAndProvideCountRTag = async (req) => {
  // Spaces etc. removed so every suggestion passes countagFormatError.
  const firstName = countagNamePart(req.query.firstName);
  const lastName = countagNamePart(req.query.lastName);
  if (!firstName || !lastName) return [];

  const isUsernameExists = async (username) => {
    return User.exists({ countrTag: username, status: STATUS.ACTIVE });
  };

  const generateUniqueUsername = async (baseUsername) => {
    let uniqueUsername = baseUsername;
    let attempt = 1;

    while (await isUsernameExists(uniqueUsername)) {
      let randomNum = Math.floor(100 + Math.random() * 900);
      uniqueUsername = `${baseUsername}${randomNum}`;
      attempt++;
      if (attempt > 10) break;
    }

    return uniqueUsername;
  };

  let baseUsernames = [
    `@${firstName.toLowerCase()}.${lastName.toLowerCase()}`,
    `@${lastName.toLowerCase()}.${firstName.toLowerCase()}`,
    `@${firstName.toLowerCase()}.${lastName.toLowerCase()}89`,
    `@${lastName.toLowerCase()}.${firstName.toLowerCase()}14`,
  ].filter(Boolean);

  let uniqueUsernames = [];
  for (let base of baseUsernames) {
    uniqueUsernames.push(await generateUniqueUsername(base));
  }

  const existingTags = await User.distinct("countrTag", {
    status: STATUS.ACTIVE,
  });

  const availableTags = uniqueUsernames.filter(
    (tag) => !existingTags.includes(tag),
  );

  return availableTags;
};

module.exports.logoutUser = async (req) => {
  const { userId } = req;
  const prefix = KEY_TYPE_PREFIXES.USER_TOKEN;
  await redisClient.del(`${prefix}:${userId}`);
};

module.exports.deleteAccount = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { userId } = req;
  const user = await User.findById(userId);
  if (!user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CUSTOMER_DOES_NOT_EXIST", lang),
    });
  }

  // Check for active orders
  const activeOrder = await Order.findOne({
    userId,
    status: {
      $in: [
        globalConstants.ORDER_STATUS.PAYMENT_PROCESSING,
        globalConstants.ORDER_STATUS.WAITING,
        globalConstants.ORDER_STATUS.IN_PROGRESS,
        globalConstants.ORDER_STATUS.READY,
      ],
    },
  });

  if (activeOrder) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CANNOT_DELETE_ACCOUNT_ACTIVE_ORDERS", lang),
    });
  }

  // Delete all user-related data and clear session info in parallel
  await Promise.all([
    // Update user: set status to DELETED, clear tokens/sessions
    User.updateOne(
      { _id: userId },
      {
        $set: {
          status: STATUS.DELETED,
          fcmToken: [],
          socketId: null,
        },
      },
    ),
    // Delete all user-related data in parallel (optimized)
    CountRTags.deleteMany({ userId }),
    FavouriteEntity.deleteMany({ userId }),
    FavouriteItem.deleteMany({ userId }),
    notificationSettings.deleteMany({ userId }),
    Cards.deleteMany({ userId }),
    Location.deleteMany({ userId }),
    CustomerOrderReport.deleteMany({ userId }),
    UserFeedback.deleteMany({ userId }),
    UserAppFeedback.deleteMany({ userId }),
    Otp.deleteMany({ userId }),
    Order.deleteMany({ userId }),
    StripePayment.deleteMany({ userId }),
    // Clear Redis token if exists
    redisClient.del(`${KEY_TYPE_PREFIXES.USER_TOKEN}:${userId}`),
  ]);
};

/**
 * Send OTP to Email (Reusable utility)
 * OTP valid for 2 minutes (120 seconds)
 */
const sendOtpToEmail = async (
  email,
  lang,
  subject = "Your Verification Code - countr",
) => {
  const redisKey = `${KEY_TYPE_PREFIXES.EMAIL_OTP}${email}`;
  const generatedOtp = crypto.randomInt(100000, 999999).toString();
  // console.log(`[OTP] Customer/Auth email=${email} otp=${generatedOtp}`); // Logs sensitive data

  await redisClient.setEx(redisKey, 120, generatedOtp);

  // Generate HTML email template with verification code
  const htmlTemplate = getVerificationCodeTemplate(generatedOtp, "2 minutes");

  const emailSent = await createMail({
    to: email,
    subject,
    html: htmlTemplate,
    text: `Your verification code is: ${generatedOtp}. It is valid for 2 minutes.`, // Plain text fallback
  });

  if (!emailSent) {
    await redisClient.del(redisKey);
    throwError({
      status: STATUS_CODES.SERVER_ERROR,
      message: t("EMAIL_SEND_ERROR", lang),
    });
  }

  return generatedOtp;
};

/**
 * Verify OTP from Redis and generate secure reset token
 * Reset token valid for 24 hours (86400 seconds)
 */
const verifyOtpFromRedis = async (email, otp, lang) => {
  const redisKey = `${KEY_TYPE_PREFIXES.EMAIL_OTP}${email}`;
  const storedOtp = await redisClient.get(redisKey);

  if (!storedOtp) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("OTP_EXPIRED", lang),
    });
  }

  if (storedOtp !== otp) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("OTP_INVALID", lang),
    });
  }

  // Generate secure reset token
  const resetToken = crypto.randomBytes(32).toString("hex");
  const resetTokenKey = `${KEY_TYPE_PREFIXES.EMAIL_OTP}${email}:resetToken`;

  // Delete OTP and store reset token with 24 hour expiry
  await Promise.all([
    redisClient.del(redisKey),
    redisClient.setEx(resetTokenKey, 86400, resetToken),
  ]);

  return resetToken;
};

/**
 * Send OTP to Email API (Single API for send + verify)
 * - Send OTP: { email }
 * - Verify OTP: { email, otp } -> Returns resetToken for password reset
 */
module.exports.sendEmailOtp = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { email, otp } = req.body;

  if (!email?.trim()) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("EMAIL_REQUIRED", lang),
    });
  }

  const trimmedEmail = email.trim().toLowerCase();
  const trimmedOtp = otp?.trim();

  if (trimmedOtp) {
    const token = await verifyOtpFromRedis(trimmedEmail, trimmedOtp, lang);
    return {
      otpVerified: true,
      token,
      message: t("OTP_VERIFIED_SUCCESS", lang),
    };
  }

  await sendOtpToEmail(trimmedEmail, lang);
  return { otpSent: true, message: t("OTP_SENT_EMAIL_SUCCESS", lang) };
};

/**
 * Reset Password (requires resetToken from headers)
 * Headers: { token: "resetToken" }
 * Payload: { email, newPassword }
 */
module.exports.resetPassword = async (req) => {
  const lang = getLanguageFromRequest(req);
  const { email, newPassword } = req.body;
  let resetToken = req.headers["token"];

  if (!resetToken?.trim()) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("RESET_TOKEN_REQUIRED", lang),
    });
  }

  // Remove Bearer prefix if present
  resetToken = resetToken.trim().replace(/^Bearer\s+/i, "");

  if (!email?.trim() || !newPassword?.trim()) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("EMAIL_AND_PASSWORD_REQUIRED", lang),
    });
  }

  const trimmedEmail = email.trim().toLowerCase();
  const resetTokenKey = `${KEY_TYPE_PREFIXES.EMAIL_OTP}${trimmedEmail}:resetToken`;

  // Verify reset token
  const storedToken = await redisClient.get(resetTokenKey);
  // console.log("Reset Password Debug:", {...}); // Logs sensitive token data
  if (!storedToken || storedToken !== resetToken) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("INVALID_RESET_TOKEN", lang),
    });
  }

  const user = await User.findOne({
    email: trimmedEmail,
    status: STATUS.ACTIVE,
    role: ROLES.CUSTOMER,
  });

  if (!user) {
    throwError({
      status: STATUS_CODES.NOT_FOUND,
      message: t("USER_NOT_FOUND", lang),
    });
  }

  user.password = await hashPassword(newPassword.trim());
  await Promise.all([user.save(), redisClient.del(resetTokenKey)]);

  return { success: true, message: t("PASSWORD_RESET_SUCCESS", lang) };
};
