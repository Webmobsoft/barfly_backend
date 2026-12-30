const express = require("express");
const router = express.Router();
const { STATUS_CODES } = require("../../../Utils/globalConstants");
const {
  register,
  login,
  countRTag,
  logoutUser,
  checkAndProvideCountRTag,
  isCountagAvailable,
  deleteAccount,
  sendEmailOtp,
  resetPassword,
  isEmailAvailable,
  appleSignIn,
  socialRegister,
} = require("./services");
const { t, getLanguageFromRequest } = require("../../../Utils/translator");

router.post("/login", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await login(req);
    return res.status(STATUS_CODES.OK).json({
      message: t("CUSTOMER_LOGIN_SUCCESS", lang),
      token: response.token,
      userDetails: response.user,
    });
  } catch (error) {
    console.error("Error while Logging-in the user: ", error.message);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_LOGIN_ERROR", lang),
      ...(error.code ? { code: error.code } : {}),
    });
  }
});

router.post("/register", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await register(req);
    return res.status(STATUS_CODES.OK).json({
      message: t("CUSTOMER_REGISTER_SUCCESS", lang),
      userObj: response.userObj,
      token: response.token,
    });
  } catch (error) {
    console.error("Error while registering the user.: ", error.message);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_REGISTER_ERROR", lang),
      ...(error.code ? { code: error.code } : {}),
    });
  }
});

router.post("/countR-tag", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    await countRTag(req);
    return res
      .status(STATUS_CODES.OK)
      .json({ message: t("COUNTR_TAG_ACCEPT_SUCCESS", lang) });
  } catch (error) {
    console.error("Error while creating CountR-Tag: ", error);

    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("COUNTR_TAG_ACCEPT_ERROR", lang),
    });
  }
});

router.get("/check-and-generate-countR-tag", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const countRTag = await checkAndProvideCountRTag(req);
    return res.status(STATUS_CODES.OK).json({
      message: t("COUNTR_TAG_GENERATE_SUCCESS", lang),
      availableTags: countRTag,
    });
  } catch (error) {
    console.error("Error while generated CountR-Tag: ", error);

    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("COUNTR_TAG_GENERATE_ERROR", lang),
    });
  }
});

// Public live check for the Countag field (design sheet 02), e.g.
// GET /api/customer/auth/countag-available?countag=jez
// -> { countag: "@jez", available: true, reason: null }
router.get("/countag-available", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const result = await isCountagAvailable(req.query.countag);
    return res.status(STATUS_CODES.OK).json(result);
  } catch (error) {
    console.error("Error while checking Countag availability: ", error);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("COUNTR_TAG_GENERATE_ERROR", lang),
    });
  }
});

router.post("/logout", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await logoutUser(req);
    return res
      .status(STATUS_CODES.OK)
      .json({ message: t("CUSTOMER_LOGOUT_SUCCESS", lang), response });
  } catch (error) {
    console.error("Error while logging out the user: ", error);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_LOGOUT_ERROR", lang),
    });
  }
});

router.post("/delete-account", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    await deleteAccount(req);
    return res
      .status(STATUS_CODES.OK)
      .json({ message: t("CUSTOMER_DELETE_ACCOUNT_SUCCESS", lang) });
  } catch (error) {
    console.error("Error while deleting the account: ", error);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_DELETE_ACCOUNT_ERROR", lang),
    });
  }
});

router.post("/send-email-otp", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await sendEmailOtp(req);
    return res.status(STATUS_CODES.OK).json(response);
  } catch (error) {
    console.error("Error in send email OTP: ", error);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("EMAIL_OTP_ERROR", lang),
    });
  }
});

router.post("/reset-password", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await resetPassword(req);
    return res.status(STATUS_CODES.OK).json(response);
  } catch (error) {
    console.error("Error in reset password: ", error);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("PASSWORD_RESET_ERROR", lang),
    });
  }
});

// Sign-up screen 1: GET /email-available?email=a@b.ch
// -> { email, available, reason: null | "INVALID" | "TAKEN" }
router.get("/email-available", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    return res.status(STATUS_CODES.OK).json(await isEmailAvailable(req.query.email));
  } catch (error) {
    console.error("Error while checking the e-mail: ", error.message);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_REGISTER_ERROR", lang),
    });
  }
});

// Sign in with Apple. Signed in: { token, userDetails }. No account yet:
// { needsCountag: true, signupToken, email, firstName, lastName }.
router.post("/apple", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const result = await appleSignIn(req);
    if (result.needsCountag) {
      return res.status(STATUS_CODES.OK).json({
        message: t("CUSTOMER_SOCIAL_NEEDS_COUNTAG", lang),
        ...result,
      });
    }
    return res.status(STATUS_CODES.OK).json({
      message: t("CUSTOMER_LOGIN_SUCCESS", lang),
      token: result.token,
      userDetails: result.user,
    });
  } catch (error) {
    console.error("Error in Apple sign-in: ", error.message);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_APPLE_SIGN_IN_FAILED", lang),
      ...(error.code ? { code: error.code } : {}),
    });
  }
});

// Apple path, screen 3: { signupToken, countrTag } -> { userObj, token }.
router.post("/social-register", async (req, res) => {
  const lang = getLanguageFromRequest(req);
  try {
    const response = await socialRegister(req);
    return res.status(STATUS_CODES.OK).json({
      message: t("CUSTOMER_REGISTER_SUCCESS", lang),
      userObj: response.userObj,
      token: response.token,
      existing: response.existing === true,
    });
  } catch (error) {
    console.error("Error in social sign-up: ", error.message);
    return res.status(error.status || STATUS_CODES.SERVER_ERROR).json({
      message: error.message || t("CUSTOMER_REGISTER_ERROR", lang),
      ...(error.code ? { code: error.code } : {}),
    });
  }
});

module.exports = router;
