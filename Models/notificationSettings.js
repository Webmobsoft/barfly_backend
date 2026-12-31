const mongoose = require("mongoose");
const Schema = mongoose.Schema;
const { ObjectId } = mongoose.Types;

const notificationSettings = new Schema(
  {
    userId: { type: ObjectId, ref: "User" },
    isEmailOn: { type: Boolean, default: true },
    isPushOn: { type: Boolean, default: true },
    // Advertising needs the guest's active consent (Switzerland / EU): off
    // until they switch it on themselves.
    isPromotionalOn: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false }
);

module.exports = mongoose.model("NotificationSettings", notificationSettings);
