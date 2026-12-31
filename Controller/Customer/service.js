const { venueWeekday, guestOpeningHours, uniqueDishes } = require("../../Utils/guestMenu");
const mongoose = require("mongoose");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const Event = require("../../Models/Event");
const { Country, State, City } = require("country-state-city");

const { ObjectId } = mongoose.Types;
const {
  STATUS_CODES,
  STATUS,
  EDIT_ACTION,
  COUNTRY_ARRAY,
  ANSWER_TYPES,
  APP_FEEDBACK_QUESTIONS,
  ROLES,
} = require("../../Utils/globalConstants");
const throwError = require("../../Utils/throwError");
const EntityDetails = require("../../Models/EntityDetails");
const Counter = require("../../Models/Counter");
const MenuCategory = require("../../Models/MenuCategory");
const MenuItem = require("../../Models/MenuItem");
const FavouriteEntity = require("../../Models/FavouriteEntity");
const ItemDetails = require("../../Models/ItemDetails");
const { generatePresignedUrl } = require("../aws-service");
const User = require("../../Models/User");
const FavouriteItem = require("../../Models/FavouriteItem");
const Cards = require("../../Models/Cards");
const Otp = require("../../Models/Otp");
const { createMail, sendSMS } = require("../../Utils/mailer");
const otpVerificationTemplate = require("../../Utils/emailTemplates/otpVerification");
const {
  haversineDistance,
  comparePassword,
  verifyTokenWithoutResponse,
} = require("../../Utils/commonFunction");
const Location = require("./../../Models/Location");
const ExtrasList = require("../../Models/ExtrasList");
const {
  COUNTER_STATES,
  getSlotLength,
  getCounterState,
  compareForGuestList,
} = require("../../Utils/ordering");
const {
  COUNTER_STATE_FIELDS,
  getBookedCounts,
  getEntityTimezone,
  getEntityStates,
  getSlotsFor,
  serializeState,
} = require("../../CustomerServices/orderingService");
const Userfeedback = require("../../Models/UserFeedback");
const SearchLogs = require("../../Models/searchLogs");
const Discount = require("../../Models/Discount");
const FeedbackQuestions = require("../../Models/FeedbackQuestions");
const Tables = require("../../Models/Tables");
const notificationSettings = require("../../Models/notificationSettings");
const { io } = require("../../app");
const { t, getLanguageFromRequest } = require("../../Utils/translator");
const verifyToken = require("../../Utils/verifyToken");
const UserAppFeedback = require("../../Models/UserAppFeedback");
const { distanceKm } = require("../../Utils/geocode");

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Restaurant list for the guest app.
//
// 1.0.3 design ("Entdecken"): `entities` is one list, nearest first when the
// app sends the guest's position (`lat`, `lng`), restaurants without known
// coordinates after them; without a position it is alphabetical. The search
// field ("Ort oder Gericht suchen") finds restaurants by name, city or a dish
// on their menu; a dish match carries `matchedDish` for the card.
//
// Older builds read `ongoingEventEntities` (guests can order right now) and
// `remainingEntities` (the soonest opening first, compareForGuestList); they
// keep their pre-1.0.3 names and order. Each entity carries `orderingState`
// for its card pill.
module.exports.getEntities = async (req) => {
  const {
    limit = 30,
    skip = 0,
    searchTerm,
    isNewlyAdded,
    isPopular,
    lat,
    lng,
  } = req.query;
  const token = req.headers["token"];
  if (token != null && typeof token === "string" && token.trim().length > 0) {
    await verifyTokenWithoutResponse(req);
  }

  const userId = req.id || req.userId;
  const favouritesList = await FavouriteEntity.find(
    { userId, isFavourite: true },
    { _id: 1, entityId: 1 },
    { lean: true }
  );

  const favouritesIdsSet = new Set();
  favouritesList.forEach((id) => {
    if (id.entityId) {
      favouritesIdsSet.add(id.entityId.toString());
    }
  });

  const query = { isOpen: true, status: STATUS.ACTIVE };
  if (isNewlyAdded) {
    const fortyEightHoursago = new Date();
    fortyEightHoursago.setHours(fortyEightHoursago.getHours() - 48);
    query.createdAt = { $gte: fortyEightHoursago };
  }

  const term = typeof searchTerm === "string" ? searchTerm.trim() : "";
  const termRegex = term ? new RegExp(escapeRegex(term), "i") : null;
  // First matching dish per restaurant (recommended and menu order first).
  const dishMatches = new Map();
  if (termRegex) {
    const items = await ItemDetails.find(
      { itemName: termRegex, inStock: { $ne: false } },
      { entityId: 1, itemName: 1, price: 1, currency: 1, menuCategoryId: 1, counterId: 1 },
    )
      .sort({ isRecommended: -1, sortIndex: 1, _id: 1 })
      .limit(500)
      .lean();
    // The counter of a dish is the one of its category (the menu loads
    // categories per counter); the item's own counterId is the fallback.
    const dishCategories = new Map(
      (
        await MenuCategory.find(
          { _id: { $in: [...new Set(items.map((i) => i.menuCategoryId).filter(Boolean))] } },
          { counterId: 1, categoryName: 1 },
        ).lean()
      ).map((c) => [String(c._id), c]),
    );
    items.forEach((item) => {
      const key = item.entityId ? String(item.entityId) : null;
      if (key && !dishMatches.has(key)) {
        const categoryId = item.menuCategoryId ? String(item.menuCategoryId) : null;
        const category = categoryId ? dishCategories.get(categoryId) : null;
        dishMatches.set(key, {
          name: item.itemName,
          price: item.price ?? null,
          currency: item.currency || null,
          // Opening the restaurant from this card jumps to the dish: its
          // counter and category are selected and the list scrolls to it.
          itemId: String(item._id),
          menuCategoryId: categoryId,
          // The app falls back to the category name when the dish's counter
          // is not the one shown (venues often copy a menu to each counter).
          categoryName: category?.categoryName || null,
          counterId:
            (category?.counterId && String(category.counterId)) ||
            (item.counterId ? String(item.counterId) : null),
        });
      }
    });
    query.$or = [
      { entityName: termRegex },
      { city: termRegex },
      { _id: { $in: [...dishMatches.keys()].map((id) => new ObjectId(id)) } },
    ];
  }

  const entities = await EntityDetails.find(query, {
    city: 1,
    entityName: 1,
    entityType: 1,
    street: 1,
    image: 1,
    views: 1,
    geo: 1,
  })
    .sort(isPopular ? { views: -1, _id: -1 } : { _id: -1 })
    .lean();

  const states = await getEntityStates(entities.map((entity) => entity._id));

  const here =
    Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== "" && lng !== ""
      ? { lat: Number(lat), lng: Number(lng) }
      : null;

  const decorated = entities.map(({ geo, ...entity }) => {
    const key = entity._id.toString();
    const known = Number.isFinite(geo?.lat) && Number.isFinite(geo?.lng);
    const nameOrCity =
      termRegex &&
      (termRegex.test(entity.entityName || "") || termRegex.test(entity.city || ""));
    return {
      ...entity,
      image: entity.image ? generatePresignedUrl(entity.image) : entity.image,
      isFavouriteEntity: favouritesIdsSet.has(key),
      orderingState: serializeState(states.get(key)),
      distanceKm:
        here && known ? Math.round(distanceKm(here, geo) * 10) / 10 : null,
      // Only when the restaurant was found through a dish.
      matchedDish: termRegex && !nameOrCity ? dishMatches.get(key) || null : null,
    };
  });

  const onlyFavourites = req.query.isFavouriteEntities == "true";
  const visible = onlyFavourites
    ? decorated.filter((entity) => entity.isFavouriteEntity)
    : decorated;

  const start = Number(skip) || 0;
  const pageSize = Number(limit) || 30;

  const byName = (a, b) =>
    (a.entityName || "").localeCompare(b.entityName || "", "de", {
      sensitivity: "base",
    });
  const nearestFirst = [...visible].sort((a, b) => {
    if (a.distanceKm != null && b.distanceKm != null) {
      return a.distanceKm - b.distanceKm || byName(a, b);
    }
    if (a.distanceKm != null) return -1;
    if (b.distanceKm != null) return 1;
    return byName(a, b);
  });

  const orderableNow = (entity) =>
    entity.orderingState.state === COUNTER_STATES.OPEN ||
    entity.orderingState.state === COUNTER_STATES.PREORDER;

  const legacy = [...visible].sort((a, b) =>
    compareForGuestList(a.orderingState, b.orderingState),
  );
  const remaining = legacy.filter((entity) => !orderableNow(entity));
  return {
    entities: nearestFirst.slice(start, start + pageSize),
    ongoingEventEntities: legacy.filter(orderableNow),
    remainingEntities: remaining.slice(start, start + pageSize),
  };
};

module.exports.addFavouriteEntity = async (req) => {
  const userId = req.id || req.userId;
  const { entityId, isFavourite } = req.body;

  if (!userId) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("USER_NOT_AUTHENTICATED", getLanguageFromRequest(req)),
    });
  }

  if (!entityId) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("ENTITY_ID_REQUIRED", getLanguageFromRequest(req)),
    });
  }

  await FavouriteEntity.updateOne(
    { userId, entityId },
    {
      isFavourite,
    },
    { upsert: true }
  );
  return;
};

module.exports.eventOpened = async (req) => {
  const { eventId } = req.body;
  await Event.updateOne({ _id: eventId }, { $inc: { activeUsers: 1 } });
};

module.exports.eventClosed = async (req) => {
  const { eventId } = req.body;
  await Event.updateOne({ _id: eventId }, { $inc: { activeUsers: -1 } });
};

module.exports.getFavouriteEvents = (req) => {
  const { userId } = req;
  return FavouriteEntity.findOne({ userId }).populate("entityId");
};

module.exports.removeFavouriteEvents = async (req) => {
  const {
    userId,
    body: { eventId },
  } = req;
  const lang = getLanguageFromRequest(req);

  const eventExists = await Event.findById(eventId);
  if (!eventExists) {
    throwError({
      status: STATUS_CODES.NOT_FOUND,
      message: t("EVENT_NOT_FOUND", lang),
    });
  }

  await UserFavourites.updateOne(
    { userId },
    { $pull: { favouritesEvents: eventId } }
  );
};

module.exports.visitorCount = async (req) => {
  const { eventId } = req.body;
  const lang = getLanguageFromRequest(req);
  const eventExists = await Event.findById(eventId);
  if (!eventExists) {
    throwError({
      status: STATUS_CODES.NOT_FOUND,
      message: t("EVENT_NOT_FOUND", lang),
    });
  }
  return Event.findOneAndUpdate({ _id: eventId }, { $inc: { visitor: 1 } });
};

// module.exports.counterList = async (req) => {
//   const { entityId, searchTerm } = req.query;
//   const query = { entityId, status: STATUS.ACTIVE };
//   if (searchTerm) {
//     query.counterName = { $regex: searchTerm, $options: "i" };
//   }
//   const counters = await Counter.find(
//     query,
//     { counterName: 1, totalTables: 1, isTableService: 1 },
//     { sort: { _id: -1 }, lean: true }
//   );
//   const counterIds = counters.map((counter) => ObjectId(counter._id));

//   const now = new Date();
//   const eventOfThisCounters = await Event.find(
//     {
//       counterIds: { $in: counterIds },
//       from: { $lte: now },
//       to: { $gte: now },
//     },
//     {
//       from: 1,
//       to: 1,
//       startingDate: 1,
//       endDate: 1,
//       isRepetitive: 1,
//       repetitiveDays: 1,
//       counterIds: 1,
//     }
//   ).lean();

//   // const counterIdsList = new Set();
//   // console.log({ eventOfThisCounters });
//   // eventOfThisCounters.forEach((event) => {
//   //   console.log({ event }, ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>");
//   //   event.counterIds.forEach((id) => counterIdsList.add(id.toString()));
//   // });

//   const counterLists = [];
//   const counterIdsSet = new Set();

//   eventOfThisCounters.forEach((event) => {
//     event.counterIds.forEach((counterId) => {
//       counterIdsSet.add(counterId.toString());
//       counterLists.push({
//         counterId: counterId.toString(),
//         eventId: event._id.toString(),
//       });
//     });
//   });

//   await EntityDetails.findByIdAndUpdate(
//     { _id: entityId },
//     { $inc: { views: 1 } }
//   );

//   const counterList = counters
//     .map((counter) => {
//       const matchedCounter = counterLists.find(
//         (c) => c.counterId == counter._id.toString()
//       );

//       return {
//         ...counter,
//         isLive: counterIdsSet.has(counter._id.toString()),
//         eventId: matchedCounter ? matchedCounter.eventId : null,
//       };
//     })
//     .sort((a, b) => b.isLive - a.isLive);

//   return counterList;
// };

// module.exports.counterList = async (req) => {
//   const { entityId, searchTerm } = req.query;
//   const query = { entityId, status: STATUS.ACTIVE };

//   if (searchTerm) {
//     query.counterName = { $regex: searchTerm, $options: "i" };
//   }

//   const counters = await Counter.find(
//     query,
//     { counterName: 1, totalTables: 1, isTableService: 1 },
//     { sort: { _id: -1 }, lean: true }
//   );

//   const counterIds = counters.map((counter) => ObjectId(counter._id));

//   const now = new Date();
//   const currentDay = (now.getDay() + 6) % 7;
//   const currentTime = now.getTime();

//   const events = await Event.find(
//     {
//       counterIds: { $in: counterIds },
//       from: { $lte: now },
//       to: { $gte: now },
//     },
//     {
//       from: 1,
//       to: 1,
//       isRepetitive: 1,
//       repetitiveDays: 1,
//       counterIds: 1,
//     }
//   ).lean();

//   const liveCounterIds = new Set();
//   const counterToEventMap = {};

//   events.forEach((event) => {
//     const fromTime = new Date(event.from).getTime();
//     const toTime = new Date(event.to).getTime();

//     if (event.isRepetitive) {
//       if (
//         Array.isArray(event.repetitiveDays) &&
//         event.repetitiveDays[currentDay]
//       ) {
//         const fromHours = new Date(event.from).getUTCHours();
//         const fromMinutes = new Date(event.from).getUTCMinutes();
//         const toHours = new Date(event.to).getUTCHours();
//         const toMinutes = new Date(event.to).getUTCMinutes();

//         const nowUTC = new Date();
//         const eventStartToday = new Date(
//           Date.UTC(
//             nowUTC.getUTCFullYear(),
//             nowUTC.getUTCMonth(),
//             nowUTC.getUTCDate(),
//             fromHours,
//             fromMinutes
//           )
//         );
//         const eventEndToday = new Date(
//           Date.UTC(
//             nowUTC.getUTCFullYear(),
//             nowUTC.getUTCMonth(),
//             nowUTC.getUTCDate(),
//             toHours,
//             toMinutes
//           )
//         );

//         if (nowUTC >= eventStartToday && nowUTC <= eventEndToday) {
//           event.counterIds.forEach((counterId) => {
//             liveCounterIds.add(counterId.toString());
//             counterToEventMap[counterId.toString()] = event._id.toString();
//           });
//         }
//       }
//     } else {
//       event.counterIds.forEach((counterId) => {
//         liveCounterIds.add(counterId.toString());
//         counterToEventMap[counterId.toString()] = event._id.toString();
//       });
//     }
//   });

//   await EntityDetails.findByIdAndUpdate(entityId, { $inc: { views: 1 } });

//   const counterList = counters
//     .map((counter) => {
//       const idStr = counter._id.toString();
//       return {
//         ...counter,
//         isLive: liveCounterIds.has(idStr),
//         eventId: counterToEventMap[idStr] || null,
//       };
//     })
//     .sort((a, b) => b.isLive - a.isLive);

//   return counterList;
// };

// Counters of a restaurant with their ordering state. `isLive` (guests can
// order now) and `eventId` (always null) stay for builds before 1.0.3.
module.exports.counterList = async (req) => {
  const { entityId, searchTerm } = req.query;
  if (!ObjectId.isValid(entityId)) return [];
  const query = { entityId: ObjectId(entityId), status: STATUS.ACTIVE };

  if (searchTerm) {
    query.counterName = { $regex: escapeRegex(searchTerm), $options: "i" };
  }

  const [counters, timezone] = await Promise.all([
    Counter.find(query, `totalTables ${COUNTER_STATE_FIELDS}`, {
      sort: { _id: -1 },
      lean: true,
    }),
    getEntityTimezone(entityId),
  ]);

  await EntityDetails.findByIdAndUpdate(entityId, { $inc: { views: 1 } });

  const now = new Date();
  return counters
    .map((counter) => {
      const orderingState = serializeState(
        getCounterState({ counter, now, timezone }),
      );
      return {
        _id: counter._id,
        counterName: counter.counterName,
        totalTables: counter.totalTables,
        isTableService: counter.isTableService,
        isSelfPickUp: counter.isSelfPickUp,
        isLive: orderingState.acceptsAsap || orderingState.acceptsSlots,
        eventId: null,
        orderingState,
        openingHours: guestOpeningHours(counter.openingHours),
        today: venueWeekday(now, timezone),
      };
    })
    .sort((a, b) => b.isLive - a.isLive);
};

// Free 15-minute pickup windows of a counter for the checkout sheet.
module.exports.getPickupSlots = async (req) => {
  const { counterId } = req.query;
  if (!ObjectId.isValid(counterId)) return { orderingState: null, slots: [] };
  const now = new Date();
  // The booked-slot count only needs the counter id, so it runs while the
  // counter is loaded instead of after it.
  const bookedCountsPromise = getBookedCounts({ counterId, now });
  const counter = await Counter.findById(counterId, COUNTER_STATE_FIELDS).lean();
  if (!counter) {
    await bookedCountsPromise.catch(() => {});
    return { orderingState: null, slots: [] };
  }

  const [timezone, bookedCounts] = await Promise.all([
    getEntityTimezone(counter.entityId),
    bookedCountsPromise,
  ]);
  const slots = await getSlotsFor(counter, { now, timezone, bookedCounts });
  return {
    orderingState: serializeState(getCounterState({ counter, now, timezone })),
    slotLengthMinutes: getSlotLength(counter),
    slots: slots.map((slot) => ({
      start: slot.start,
      end: slot.end,
      remaining: slot.remaining,
    })),
  };
};

// Categories of a counter in the owner's menu order.
module.exports.getCounterMenuCategory = async (req) => {
  const { counterId, searchTerm } = req.query;

  // Without a counter this used to return the categories of every venue (a
  // full scan); the apps always send one.
  if (!counterId) return [];
  const query = { counterId };
  if (searchTerm) {
    query.categoryName = { $regex: escapeRegex(searchTerm), $options: "i" };
  }

  return await MenuCategory.find(query).sort({ sortIndex: 1, _id: 1 }).lean();
};

// The extras lists of each item, as guests may pick them: only lists that
// still exist, only extras that are switched on.
const attachExtrasLists = async (entityId, items) => {
  const listIds = [
    ...new Set(items.flatMap((item) => (item.extrasListIds || []).map(String))),
  ];
  const lists = listIds.length
    ? await ExtrasList.find({
        _id: { $in: listIds },
        entityId,
        status: STATUS.ACTIVE,
      }).lean()
    : [];
  const byId = new Map(lists.map((list) => [String(list._id), list]));
  return items.map((item) => ({
    ...item,
    extrasLists: (item.extrasListIds || [])
      .map((id) => byId.get(String(id)))
      .filter(Boolean)
      .map((list) => ({
        _id: list._id,
        name: list.name,
        extras: (list.extras || []).filter((extra) => extra.available !== false),
        // Separate, so older app versions do not offer them.
        soldOut: (list.extras || []).filter((extra) => extra.available === false),
      }))
      .filter((list) => list.extras.length + list.soldOut.length > 0),
  }));
};

// Items of one category, in the owner's order. Sold-out items are not shown
// to guests at all.
module.exports.getMenuItems = async (req) => {
  let { menuCategoryId, searchTerm, counterId, entityId } = req.query;

  let filter = { counterId: counterId, entityId, inStock: true };

  if (searchTerm && searchTerm.trim()) {
    filter.itemName = { $regex: escapeRegex(searchTerm.trim()), $options: "i" };
  }
  if (!ObjectId.isValid(menuCategoryId)) return [];
  const menuCategory = await MenuCategory.findById(menuCategoryId, {
    categoryName: 1,
    entityId: 1,
  }).lean();
  if (!menuCategory) {
    return [];
  }
  const categoryName = menuCategory.categoryName;
  if (categoryName) {
    // Items of every category of this venue with the same name (the menu
    // groups categories by name). Filtering in the query instead of loading
    // the whole counter menu and filtering in JS.
    const categoryIds = await MenuCategory.find({
      entityId: entityId || menuCategory.entityId,
      categoryName,
    }).distinct("_id");
    filter.menuCategoryId = { $in: categoryIds };
  }
  const menuItems = await ItemDetails.find(filter)
    .sort({ sortIndex: 1, _id: 1 })
    .populate("menuCategoryId")
    .lean();

  const menuItemsResp = menuItems.reduce((acc, menuItem) => {
    let itemDetails = menuItem.item;
    menuItem.image = generatePresignedUrl(menuItem.image);
    delete menuItem.item;
    delete menuItem.itemId;
    acc.push({
      ...menuItem,
      ...itemDetails,
    });
    return acc;
  }, []);
  return attachExtrasLists(entityId, menuItemsResp);
};

// The items the merchant starred, in menu order (category, then item).
module.exports.getRecommendedItems = async (req) => {
  const { entityId, counterId, searchTerm } = req.query;

  // Return empty array if counterId is not provided or invalid
  if (!counterId || counterId.trim() === "") {
    return [];
  }

  const query = {
    entityId,
    counterIds: counterId,
    isRecommended: true,
    inStock: true,
  };

  if (searchTerm) {
    query.itemName = { $regex: escapeRegex(searchTerm), $options: "i" };
  }

  const allItems = (
    await ItemDetails.find(query)
      .sort({ sortIndex: 1, _id: 1 })
      .populate("menuCategoryId")
      .lean()
  ).sort(
    (a, b) =>
      (a.menuCategoryId?.sortIndex || 0) - (b.menuCategoryId?.sortIndex || 0)
  );

  const dishes = uniqueDishes(
    allItems.filter((item) => item.menuCategoryId?.counterId == counterId),
  );
  dishes.forEach((item) => {
    item.image = generatePresignedUrl(item.image);
  });

  return attachExtrasLists(entityId, dishes);
};

module.exports.addExistingItemToMenu = async (req) => {
  const { menuId, itemId } = req.body;
  const itemDetails = await MenuItem.findById(itemId).lean();
  const menuCategory = await MenuCategory.findById(menuId).lean();
  const updateSet = {
    entityId: req.entityId,
    counterId: menuId,
    itemId: itemId,
    price: itemDetails.price,
    availableQuantity: itemDetails.availableQuantity ?? 10000000000,
    currency: itemDetails.currency,
    menuCategoryId: menuCategory._id,
  };
  await ItemDetails.updateOne(
    { _id: itemId },
    { $set: updateSet },
    { upsert: true }
  ).lean();
};

module.exports.updateLanguage = async (req) => {
  const { selectedLanguage } = req.body;
  await User.updateOne(
    { id: req.id },
    { $set: { language: selectedLanguage } },
    { upsert: true }
  );
};

module.exports.updateFavouriteItem = async (req) => {
  const userId = req.userId;
  const { menuId, itemId, isFavourite } = req.body;
  const lang = getLanguageFromRequest(req);
  const menuCategory = await MenuCategory.findById(menuId, { counterId: 1 });
  if (!menuCategory) {
    throwError({
      status: STATUS_CODES.NOT_FOUND,
      message: t("MENU_NOT_FOUND", lang),
    });
  }
  await FavouriteItem.updateOne(
    { userId, favouriteItemId: itemId, counterId: menuCategory.counterId },
    {
      $set: {
        isFavourite,
      },
    },
    { upsert: true }
  );
  return;
};

module.exports.getFavouriteItems = async (req) => {
  const { counterId } = req.query;
  const favouriteItemList = await FavouriteItem.find(
    {
      userId: req.userId,
      counterId: counterId,
      isFavourite: true,
    },
    { favouriteItemId: 1 }
  );

  const searchTerm = req.query.searchTerm?.trim();

  const favouriteItemIds = favouriteItemList.map(
    (item) => item.favouriteItemId
  );

  const menuItems = await ItemDetails.aggregate([
    {
      $match: {
        counterId: ObjectId(counterId),
      },
    },
    {
      $lookup: {
        from: "menuitems",
        localField: "itemId",
        foreignField: "_id",
        as: "item",
      },
    },
    {
      $unwind: "$item",
    },
    {
      $match: {
        "item._id": { $in: favouriteItemIds },
      },
    },
    ...(searchTerm
      ? [
          {
            $match: {
              "item.itemName": { $regex: searchTerm, $options: "i" },
            },
          },
        ]
      : []),
    {
      $project: {
        "item._id": 1,
        "item.itemName": 1,
        "item.description": 1,
        "item.type": 1,
        "item.price": 1,
        "item.currency": 1,
        "item.image": 1,
        "item.quantity": 1,
        price: 1,
        availableQuantity: 1,
        counterId: 1,
        entityId: 1,
        createdAt: 1,
        updatedAt: 1,
        currency: 1,
      },
    },
    {
      $sort: { updatedAt: -1 },
    },
  ]);

  const menuItemsResp = menuItems.reduce((acc, menuItem) => {
    const itemDetails = menuItem.item;
    delete menuItem.item;
    itemDetails.image = generatePresignedUrl(itemDetails.image);
    delete menuItem.itemId;
    acc.push({
      ...menuItem,
      isFavourite: true,
      ...itemDetails,
    });
    return acc;
  }, []);
  return menuItemsResp;
};

module.exports.addCards = async (req) => {
  const {
    userId,
    body: { cardHolderName, cardNo, cardExpireAt, securityCode, type },
  } = req;
  const lang = getLanguageFromRequest(req);

  const user = await User.findById(userId);
  if (!user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("USER_DOES_NOT_EXIST", lang),
    });
  }

  const cardObj = {
    cardHolderName,
    cardNo,
    cardExpireAt,
    securityCode,
    type,
    status: STATUS.ACTIVE,
    userId: user._id,
  };
  await Cards.create(cardObj);
  return t("CARD_ADDED_SUCCESS", lang);
};

module.exports.getUserCards = async (req) => {
  const { userId } = req;
  const cardDetails = await Cards.find({
    userId,
    status: STATUS.ACTIVE,
  }).lean();
  return cardDetails;
};

module.exports.editOrDeleteCards = async (req) => {
  const {
    userId,
    body: {
      cardId,
      cardHolderName,
      cardNo,
      cardExpireAt,
      securityCode,
      action,
    },
  } = req;

  let message = "";
  const lang = getLanguageFromRequest(req);

  const cardDetails = await Cards.findOne({
    userId,
    _id: cardId,
    status: STATUS.ACTIVE,
  });

  if (!cardDetails) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("CARD_NOT_FOUND", lang),
    });
  }

  if (action === EDIT_ACTION.EDIT) {
    if (cardHolderName) cardDetails.cardHolderName = cardHolderName;
    if (cardNo) cardDetails.cardNo = cardNo;
    if (cardExpireAt) cardDetails.cardExpireAt = cardExpireAt;
    if (securityCode) cardDetails.securityCode = securityCode;
    message = t("CARD_UPDATE_SUCCESS", lang);
  }

  if (action === EDIT_ACTION.DELETE) {
    cardDetails.status = STATUS.DELETED;
    message = t("CARD_DELETE_SUCCESS", lang);
  }
  await cardDetails.save();

  return message;
};

module.exports.getUserDetails = async (req) => {
  const { userId } = req;
  const lang = getLanguageFromRequest(req);
  const userDetails = await User.findOne({
    _id: userId,
    status: STATUS.ACTIVE,
  });

  if (!userDetails) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("USER_DOES_NOT_EXIST", lang),
    });
  }

  return {
    ...userDetails.toObject(),
  };
};

module.exports.updateUserDetails = async (req) => {
  const {
    userId,
    body: { email, contactNumber, newPassword, enteredOtp },
  } = req;
  console.log({ body: req.body });

  let message = "";
  const lang = getLanguageFromRequest(req);

  if (newPassword) {
    const userPass = await User.findOne({ _id: userId });
    if (!userPass) {
      throwError({
        status: STATUS_CODES.NOT_FOUND,
        message: t("USER_NOT_FOUND", lang),
      });
    }

    const passwordCompare = await comparePassword(
      newPassword,
      userPass.password
    );
    if (passwordCompare) {
      throwError({
        status: STATUS_CODES.BAD_REQUEST,
        message: t("PASSWORD_REUSE_ERROR", lang),
      });
    }

    const passwordChange = bcrypt.hashSync(newPassword, 10);
    userPass.password = passwordChange;
    await userPass.save();

    message = t("PASSWORD_UPDATE_SUCCESS", lang);
    return message;
  }

  const query = {
    status: STATUS.ACTIVE,
    role: ROLES.CUSTOMER,
    _id: { $ne: userId },
  };
  if (email) {
    query.email = email;
  }
  if (contactNumber) {
    query.contactNumber = contactNumber;
  }

  const user = await User.findOne(query);
  if (user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: email
        ? t("EMAIL_ALREADY_EXISTS", lang, { email })
        : t("CONTACT_NUMBER_ALREADY_EXISTS", lang, { contactNumber }),
    });
  }

  if (email) {
    if (!enteredOtp) {
      const otp = crypto.randomInt(100000, 999999).toString();
      console.log(`[OTP] Customer/EmailUpdate email=${email} otp=${otp}`);
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000);

      await Otp.findOneAndUpdate(
        { email },
        { otp, userId, expiresAt },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      console.log({ otp });

      const mail_data = {
        to: email,
        subject: "COUNTR: OTP for Email Update",
        html: otpVerificationTemplate(otp, "Email Update"),
      };

      console.log({ mail_data });

      createMail(mail_data);
      await User.updateOne({ _id: userId }, { emailOtpVerified: false });

      message = t("OTP_SENT_NEW_EMAIL", lang);
      return message;
    } else {
      const otpRecord = await Otp.findOne({ email });
      if (
        !otpRecord ||
        otpRecord.otp !== enteredOtp ||
        new Date() > otpRecord.expiresAt
      ) {
        throwError({
          status: STATUS_CODES.BAD_REQUEST,
          message: t("INVALID_OR_EXPIRED_OTP", lang),
        });
      }

      await Otp.deleteOne({ email });

      await User.updateOne({ _id: userId }, { email, emailOtpVerified: true });

      message = t("EMAIL_UPDATE_SUCCESS", lang);
      return { message };
    }
  }

  if (contactNumber) {
    if (!enteredOtp) {
      const otp = crypto.randomInt(100000, 999999).toString();
      console.log(`[OTP] Customer/MobileUpdate contactNumber=${contactNumber} otp=${otp}`);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

      await Otp.findOneAndUpdate(
        { contactNumber },
        { otp, userId, expiresAt },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      const smsMessage = t("OTP_SMS_MESSAGE", lang, { otp });

      await sendSMS({ toPhoneNumber: contactNumber, message: smsMessage });

      await User.updateOne({ _id: userId }, { phoneOtpVerified: false });

      return { message: t("OTP_SENT_NEW_MOBILE", lang) };
    } else {
      const otpRecord = await Otp.findOne({ contactNumber });
      if (
        !otpRecord ||
        otpRecord.otp !== enteredOtp ||
        new Date() > otpRecord.expiresAt
      ) {
        throwError({
          status: STATUS_CODES.BAD_REQUEST,
          message: t("INVALID_OR_EXPIRED_OTP", lang),
        });
      }

      await Otp.deleteOne({ contactNumber });

      await User.updateOne(
        { _id: userId },
        { contactNumber, phoneOtpVerified: true }
      );

      message = t("MOBILE_UPDATE_SUCCESS", lang);
      return { message };
    }
  }
};

module.exports.processLocationForUser = async (req) => {
  const { userId, latitude, longitude, locationEnabled } = req.body;
  const lang = getLanguageFromRequest(req);
  const insideArea =
    latitude >= 10 && latitude <= 20 && longitude >= 30 && longitude <= 40;

  const referencePoint = { lat: 30.642803, lon: 76.816902 };
  const distance = await haversineDistance(
    latitude,
    longitude,
    referencePoint.lat,
    referencePoint.lon
  );
  console.log({ distance });

  const user = await User.findById(userId);
  if (!user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("USER_NOT_FOUND", lang),
    });
  }
  if (locationEnabled) {
    await User.updateOne({ _id: userId }, { $set: { locationEnabled: true } });
  }
  let locationSaved = false;
  if (user.locationEnabled) {
    await Location.create({
      userId: user._id,
      latitude,
      longitude,
    });
    locationSaved = true;
  }

  return {
    insideArea,
    distanceInKm: distance,
    locationSaved,
  };
};

module.exports.userFeedback = async (req) => {
  const {
    userId,
    body: { entityId, answers },
  } = req;
  const lang = getLanguageFromRequest(req);

  const user = await User.findById(userId);
  if (!user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("USER_DOES_NOT_EXIST", lang),
    });
  }

  const entity = await EntityDetails.findById(entityId);
  if (!entity) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("ENTITY_NOT_FOUND", lang),
    });
  }

  if (!Array.isArray(answers) || answers.length === 0) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("FEEDBACK_ANSWERS_REQUIRED", lang),
    });
  }

  for (const answer of answers) {
    if (!answer.questionId || answer.value === undefined) {
      throwError({
        status: STATUS_CODES.BAD_REQUEST,
        message: t("FEEDBACK_INVALID_ANSWER", lang),
      });
    }
  }

  const feedbackObj = {
    userId,
    entityId: entity._id,
    answers,
  };

  const feebackFromUser = await Userfeedback.create(feedbackObj);
  io.to(entityId.toString()).emit("feedback", feebackFromUser);
};
module.exports.userAppFeedback = async (req) => {
  const userId = req.userId || req.id;
  const { answers } = req.body;
  const lang = getLanguageFromRequest(req);

  if (!userId) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("USER_NOT_AUTHENTICATED", lang),
    });
  }

  const user = await User.findById(userId);
  if (!user) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("USER_DOES_NOT_EXIST", lang),
    });
  }

  if (!Array.isArray(answers) || answers.length === 0) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("FEEDBACK_ANSWERS_REQUIRED", lang),
    });
  }

  for (const answer of answers) {
    if (!answer.questionId || answer.answer === undefined) {
      throwError({
        status: STATUS_CODES.BAD_REQUEST,
        message: t("FEEDBACK_INVALID_ANSWER", lang),
      });
    }
    // Validate questionId exists in hardcoded questions
    const question = APP_FEEDBACK_QUESTIONS.find(
      (q) => q.id === answer.questionId
    );
    if (!question) {
      throwError({
        status: STATUS_CODES.BAD_REQUEST,
        message: t("FEEDBACK_QUESTION_NOT_FOUND", lang),
      });
    }
    // Validate answer type (must be number or string)
    if (
      typeof answer.answer !== "number" &&
      typeof answer.answer !== "string"
    ) {
      throwError({
        status: STATUS_CODES.BAD_REQUEST,
        message: t("FEEDBACK_INVALID_ANSWER_TYPE", lang),
      });
    }
  }

  const feedbackObj = {
    userId,
    answers,
  };

  const feedbackFromUser = await UserAppFeedback.create(feedbackObj);
  return feedbackFromUser;
};

exports.getAllcountries = () => {
  const data = COUNTRY_ARRAY;
  return { data };
};

exports.getCountryByIsoCode = ({ req }) => {
  const { isoCode } = req.query;
  const countries = Country.getAllCountries();
  const country = countries.find((country) => country.isoCode === isoCode);
  if (!country) {
    throw new Error(`Country with ISO code ${isoCode} not found.`);
  }
  const states = State.getStatesOfCountry(isoCode);
  const data = {
    country: country.name,
    isoCode: country.isoCode,
    statesList: states.map((state) => ({
      state: state.name,
      isoCode: state.isoCode,
    })),
  };
  return { data };
};

exports.getCitiesOfStates = async (req) => {
  const { countryCode, stateCode } = req.query;
  const cities = City.getCitiesOfState(countryCode, stateCode);
  return cities;
};

exports.createSearchLogs = async (req) => {
  const {
    userId,
    body: { entityId },
  } = req;

  const existingLog = await SearchLogs.findOne({ userId, entityId });

  if (existingLog) {
    return SearchLogs.updateOne(
      { _id: existingLog._id },
      { $set: { createdAt: new Date(), isRemoved: false } }
    );
  }

  return SearchLogs.create({ userId, entityId });
};

exports.getSearchLogs = async (req) => {
  const { userId } = req;
  const logs = await SearchLogs.find({ userId, isRemoved: false })
    .sort({ createdAt: -1 })
    .populate({
      path: "entityId",
      select: "entityName city state country image",
      model: "EntityDetails",
    });
  logs.map((items) => {
    if (!items.entityId.image) {
      return items;
    }

    items.entityId.image = generatePresignedUrl(items.entityId.image);
    return items;
  });

  return logs;
};

exports.removeLogs = async (req) => {
  const {
    userId,
    body: { entityId, isRemoved },
  } = req;
  const lang = getLanguageFromRequest(req);

  const logs = await SearchLogs.findOne({ userId, entityId, isRemoved: false });
  if (!logs) {
    throwError({
      status: STATUS_CODES.BAD_REQUEST,
      message: t("LOGS_NOT_FOUND", lang),
    });
  }
  if (isRemoved) logs.isRemoved = isRemoved;

  return logs.save();
};

exports.newlyAddedEntities = async () => {
  const fortyEightHoursago = new Date();
  fortyEightHoursago.setHours(fortyEightHoursago.getHours() - 48);

  const entities = await EntityDetails.find({
    createdAt: { $gte: fortyEightHoursago },
    status: STATUS.ACTIVE,
  }).sort({ createdAt: -1 });

  entities.map((entity) => {
    entity.image = generatePresignedUrl(entity.image);
    return entity;
  });
  return entities;
};

exports.popularEntities = async () => {
  const popular = await EntityDetails.find(
    { status: STATUS.ACTIVE },
    { entityName: 1, city: 1, views: 1, country: 1, status: 1, image: 1 }
  )
    .sort({ views: -1 })
    .limit(10);

  popular.map((entity) => {
    if (entity.image != null) {
      entity.image = generatePresignedUrl(entity.image);
    }
    return entity;
  });
  return popular;
};

module.exports.entityOffers = async () => {
  const projection = {
    code: 1,
    type: 1,
    value: 1,
    description: 1,
    entityId: 1,
    colourTheme: 1,
  };
  const coupons = await Discount.find({}, projection).populate({
    path: "entityId",
    select: "entityName image city country status",
    model: "EntityDetails",
  });

  coupons.forEach((coupon) => {
    if (coupon.entityId?.status === STATUS.ACTIVE) {
      coupon.entityId.image = generatePresignedUrl(coupon.entityId.image);
    }
  });

  return coupons;
};

module.exports.getFeedbackQuestions = async (req) => {
  const entityId = req.query?.entityId || req.entityId;

  const feedbackQuestions = await FeedbackQuestions.find({ entityId }).lean();
  if (!feedbackQuestions || feedbackQuestions.length === 0) return [];

  const questionsWithAnswerTypeKey = feedbackQuestions.map((question) => {
    let answerTypeKey = null;

    for (const [key, values] of Object.entries(ANSWER_TYPES)) {
      if (
        Array.isArray(question.answerType) &&
        question.answerType.length === values.length &&
        question.answerType.every((val) => values.includes(val))
      ) {
        answerTypeKey = key;
        break;
      }
    }

    return {
      ...question,
      answerTypeKey,
    };
  });

  return questionsWithAnswerTypeKey;
};

module.exports.getFeedbackAppQuestions = async (req) => {
  const userId = req.userId || req.id;
  const lang = getLanguageFromRequest(req);

  if (!userId) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("USER_NOT_AUTHENTICATED", lang),
    });
  }

  // Return translated questions based on user's language
  const translatedQuestions = APP_FEEDBACK_QUESTIONS.map((question) => {
    const translationKey = `app_feedback_q${question.id.replace(
      "appFeedback",
      ""
    )}`;

    const result = {
      id: question.id,
      question: t(translationKey, lang),
      answerType: question.answerType,
    };

    // Add translated options for FRIENDLY answer type
    if (question.answerType === "FRIENDLY" && ANSWER_TYPES.FRIENDLY) {
      result.options = ANSWER_TYPES.FRIENDLY.map((option) => {
        const translatedValue = t(option, lang);
        return {
          value: translatedValue, // Use translated value for submission
          label: translatedValue, // Use translated value for display
        };
      });
    }

    return result;
  });

  return translatedQuestions;
};

module.exports.getUserAppFeedbackAnswers = async (req) => {
  const userId = req.userId || req.id;
  const lang = getLanguageFromRequest(req);

  if (!userId) {
    throwError({
      status: STATUS_CODES.NOT_AUTHORIZED,
      message: t("USER_NOT_AUTHENTICATED", lang),
    });
  }

  // Find the most recent feedback submission from this user
  const userFeedback = await UserAppFeedback.findOne({ userId })
    .sort({ createdAt: -1 })
    .lean();

  if (!userFeedback) {
    return null;
  }

  // Translate answers to current user language
  const translatedAnswers = userFeedback.answers.map((answer) => {
    const question = APP_FEEDBACK_QUESTIONS.find(
      (q) => q.id === answer.questionId
    );

    // For FRIENDLY type answers, check if the answer is a translatable option
    if (question && question.answerType === "FRIENDLY") {
      // Check if answer exists in any language's FRIENDLY options
      const isTranslatableOption = ANSWER_TYPES.FRIENDLY.some(
        (option) =>
          t(option, "en") === answer.answer || t(option, "de") === answer.answer
      );

      if (isTranslatableOption) {
        // Find the original English key
        let originalKey = answer.answer;
        for (const option of ANSWER_TYPES.FRIENDLY) {
          if (
            t(option, "en") === answer.answer ||
            t(option, "de") === answer.answer
          ) {
            originalKey = option;
            break;
          }
        }
        // Translate to current language
        return {
          questionId: answer.questionId,
          answer: t(originalKey, lang),
        };
      }
    }

    // Return as-is for other types or non-translatable strings
    return answer;
  });

  return {
    feedbackId: userFeedback._id,
    submittedAt: userFeedback.createdAt,
    answers: translatedAnswers,
  };
};

module.exports.getTablesUserSide = async (req) => {
  const { entityId, counterId } = req.query;
  const query = {
    entityId,
    counterIds: counterId,
    status: { $ne: STATUS.DELETED },
  };

  const tables = await Tables.findOne(query, {
    tableCount: 1,
    counterIds: 1,
    entityId: 1,
    tableSectionName: 1,
    tableSetionNo: 1,
  })
    .populate({
      path: "counterIds",
      model: "Counter",
    })
    .lean();

  if (!tables) {
    return [];
  }
  // console.log("reache dehr ehr vef[ier");
  // if (tables.isTableService) {
  //   console.log("eache dher er");
  //   return tables;
  // }

  const tablesRes = [];
  const counterIdStr = String(counterId);
  tables.counterIds.forEach((counter) => {
    const cId = counter?._id?.toString?.() ?? counter?.toString?.();
    if (cId === counterIdStr && counter?.isTableService === true) {
      tablesRes.push({
        tableCount: tables.tableCount ?? [],
        tableSectionName: tables.tableSectionName,
        tableSetionNo: tables.tableSetionNo,
        entityId: tables.entityId,
      });
    }
  });

  return tablesRes;
};

module.exports.fetchNotificationSettings = async (req) => {
  // Accounts without saved settings get the defaults (orders and receipts on,
  // advertising off); the app would otherwise show every switch as off.
  return notificationSettings.findOneAndUpdate(
    { userId: req.userId },
    { $setOnInsert: { userId: req.userId } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
};

module.exports.updateNotificationSettings = async (req) => {
  const { isEmailOn, isPushOn, isPromotionalOn, value } = req.body;
  let updatedValue = {};
  if (isEmailOn == true) {
    updatedValue = {
      isEmailOn: value,
    };
  } else if (isPushOn == true) {
    updatedValue = {
      isPushOn: value,
    };
  } else if (isPromotionalOn) {
    updatedValue = {
      isPromotionalOn: value,
    };
  }

  await notificationSettings.updateOne(
    { userId: req.userId },
    { $set: updatedValue },
    { upsert: true, setDefaultsOnInsert: true }
  );
  return;
};

module.exports.getPlatformFee = async (req) => {
  const { entityId, eventId } = req.query;
  // Flat CHF amount per order
  const platformFee = Number(global.PLATFORM_FEES) || 0;
  return { platformFee };
};
